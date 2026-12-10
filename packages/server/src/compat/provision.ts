/**
 * The TLS provisioning of the compatibility facade — spec chapter 11 §3 and C5.
 *
 * `grb compat setup` provisions a locally trusted CA and per-host certificates under the
 * config directory, idempotently: a second run reuses the existing CA and reuses existing
 * host certificates. No private key material is ever printed or returned; file permissions
 * are tightened on POSIX. The hosts-file entries and the per-OS trust command are printed
 * for the user to apply — the hosts file is never edited silently (chapter 11 §3).
 */

import fs from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { platform } from 'node:os';
import tls from 'node:tls';

import forge from 'node-forge';

/** The reserved hostname suffix of the fake host — chapter 11 §3. */
export const GRB_TEST_SUFFIX = '.grb.test';

/** The loopback address every `<remote>.grb.test` resolves to — chapter 11 §3. */
export const COMPAT_LOOPBACK = '127.0.0.1';

/** The default TLS port of the facade — chapter 11 §3. */
export const DEFAULT_COMPAT_PORT = 443;

/** The name of the CA certificate file inside the compat directory. */
export const CA_CERT_FILE = 'ca.pem';
/** The name of the CA key file inside the compat directory — never printed. */
export const CA_KEY_FILE = 'ca-key.pem';

/** The common name of the provisioning CA. */
const CA_COMMON_NAME = 'Git Remote Bridge Local CA';

/** The validity window of generated certificates, in days. */
const CERT_VALIDITY_DAYS = 825;

/** The file mode of private keys on POSIX — owner read/write only. */
const KEY_MODE = 0o600;
/** The file mode of certificates on POSIX. */
const CERT_MODE = 0o644;

/** The DNS label rule a Remote name must satisfy (chapter 11 §3: rejected at setup time). */
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

/** True when `name` is a valid DNS label — the only Remote names the facade can serve. */
export function isDnsLabel(name: string): boolean {
  return name.length > 0 && name.length <= 63 && DNS_LABEL.test(name);
}

/** The fake host name of a Remote — `<remote>.grb.test` (chapter 11 §3, C4). */
export function compatHostOf(remoteName: string): string {
  return `${remoteName.toLowerCase()}${GRB_TEST_SUFFIX}`;
}

/** The cert file of a Remote's fake host inside the compat directory. */
export function hostCertFile(dir: string, remoteName: string): string {
  return join(dir, `${compatHostOf(remoteName)}.pem`);
}

/** The key file of a Remote's fake host inside the compat directory — never printed. */
export function hostKeyFile(dir: string, remoteName: string): string {
  return join(dir, `${compatHostOf(remoteName)}-key.pem`);
}

/** The compat directory under the config directory — chapter 11 C5. */
export function compatDirOf(configPath: string): string {
  return join(dirname(configPath), 'compat');
}

/** The hosts-file path of the running platform — printed by setup, never edited. */
export function hostsFilePath(os: NodeJS.Platform = platform()): string {
  switch (os) {
    case 'win32':
      return String.raw`C:\Windows\System32\drivers\etc\hosts`;
    case 'darwin':
      return '/etc/hosts';
    default:
      return '/etc/hosts';
  }
}

/** The hosts-file line one fake host needs — chapter 11 §3. */
export function hostsEntryOf(remoteName: string): string {
  return `${COMPAT_LOOPBACK} ${compatHostOf(remoteName)}`;
}

/** The exact trust command of the running platform for the given CA certificate. */
export function trustCommand(caCertPath: string, os: NodeJS.Platform = platform()): string {
  switch (os) {
    case 'darwin':
      return `sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain "${caCertPath}"`;
    case 'win32':
      return `certutil -addstore -f Root "${caCertPath}"`;
    default:
      return (
        `sudo cp "${caCertPath}" /usr/local/share/ca-certificates/git-remote-bridge-local.crt && ` +
        'sudo update-ca-certificates   # Debian/Ubuntu; on Fedora/RHEL: sudo cp to /etc/pki/ca-trust/source/anchors/ && sudo update-ca-trust'
      );
  }
}

/** One Remote's provisioning outcome. */
export interface ProvisionedHost {
  /** The Remote name. */
  readonly remote: string;
  /** The fake host name. */
  readonly host: string;
  /** True when the certificate already existed and was reused. */
  readonly reused: boolean;
  /** The path of the host certificate. */
  readonly certPath: string;
}

/** The result of one `grb compat setup` provisioning pass. */
export interface ProvisionResult {
  /** The compat directory everything lives in. */
  readonly dir: string;
  /** The path of the CA certificate. */
  readonly caCertPath: string;
  /** True when the CA already existed and was reused. */
  readonly caReused: boolean;
  /** The per-Remote outcomes, in config order. */
  readonly hosts: readonly ProvisionedHost[];
}

/** The inputs of provisioning — no secrets, only paths and names. */
export interface ProvisionOptions {
  /** The compat directory (usually `<config-dir>/compat`). */
  readonly dir: string;
  /** Every configured Remote name, in config order. */
  readonly remoteNames: readonly string[];
}

/** Read a file if it exists, otherwise `undefined`. */
async function readIfExists(path: string): Promise<string | undefined> {
  try {
    return await fs.readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}

/** Tighten the permissions of a file on POSIX; a no-op on Windows. */
async function tightenPermissions(path: string, mode: number): Promise<void> {
  if (platform() === 'win32') return;
  await fs.chmod(path, mode);
}

/** A PEM-serialised self-signed CA certificate with its private key. */
function generateCa(): { cert: string; key: string } {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setDate(cert.validity.notBefore.getDate() + CERT_VALIDITY_DAYS * 2);
  const attrs = [{ name: 'commonName', value: CA_COMMON_NAME }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, critical: true },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return {
    cert: forge.pki.certificateToPem(cert),
    key: forge.pki.privateKeyToPem(keys.privateKey),
  };
}

/** A PEM-serialised host certificate for `host`, signed by the loaded CA. */
function generateHostCert(
  caCert: forge.pki.Certificate,
  caKey: forge.pki.rsa.PrivateKey,
  host: string,
): { cert: string; key: string } {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = String(Date.now());
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setDate(cert.validity.notBefore.getDate() + CERT_VALIDITY_DAYS);
  cert.setSubject([{ name: 'commonName', value: host }]);
  cert.setIssuer([{ name: 'commonName', value: CA_COMMON_NAME }]);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    {
      name: 'subjectAltName',
      altNames: [
        { type: 2, value: host },
        { type: 2, value: `*${GRB_TEST_SUFFIX}` },
        { type: 7, ip: COMPAT_LOOPBACK },
      ],
    },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
  ]);
  cert.sign(caKey, forge.md.sha256.create());
  return {
    cert: forge.pki.certificateToPem(cert),
    key: forge.pki.privateKeyToPem(keys.privateKey),
  };
}

/**
 * Provision the CA and the per-Remote host certificates — chapter 11 C5.
 *
 * Idempotent: an existing CA is reused; existing host certificates are reused. A Remote name
 * that is not a valid DNS label throws — the rejection happens at setup time (chapter 11 §3).
 */
export async function provisionCompatCerts(options: ProvisionOptions): Promise<ProvisionResult> {
  for (const name of options.remoteNames) {
    if (!isDnsLabel(name)) {
      throw new Error(
        `remote "${name}" is not a valid DNS label — rename the remote; ` +
          `the fake host <remote>.grb.test must be a legal host name (chapter 11 §3)`,
      );
    }
  }
  if (options.remoteNames.length === 0) {
    throw new Error(
      'compat setup needs at least one Remote — nothing to provision a fake host for (chapter 11 §3)',
    );
  }

  await fs.mkdir(options.dir, { recursive: true });
  if (platform() !== 'win32') {
    await fs.chmod(options.dir, 0o700).catch(() => undefined);
  }

  const caCertPath = join(options.dir, CA_CERT_FILE);
  const caKeyPath = join(options.dir, CA_KEY_FILE);
  const existingCaCert = await readIfExists(caCertPath);
  const existingCaKey = await readIfExists(caKeyPath);
  let caReused = true;
  let caPem = existingCaCert;
  let caKeyPem = existingCaKey;
  if (existingCaCert === undefined || existingCaKey === undefined) {
    const generated = generateCa();
    caPem = generated.cert;
    caKeyPem = generated.key;
    await fs.writeFile(caCertPath, caPem, { mode: CERT_MODE });
    await fs.writeFile(caKeyPath, caKeyPem, { mode: KEY_MODE });
    await tightenPermissions(caKeyPath, KEY_MODE);
    caReused = false;
  }

  const caCert = forge.pki.certificateFromPem(caPem as string);
  const caKey = forge.pki.privateKeyFromPem(caKeyPem as string);

  const hosts: ProvisionedHost[] = [];
  for (const name of options.remoteNames) {
    const certPath = hostCertFile(options.dir, name);
    const keyPath = hostKeyFile(options.dir, name);
    const existingCert = await readIfExists(certPath);
    const existingKey = await readIfExists(keyPath);
    let reused = true;
    if (existingCert === undefined || existingKey === undefined) {
      const generated = generateHostCert(caCert, caKey, compatHostOf(name));
      await fs.writeFile(certPath, generated.cert, { mode: CERT_MODE });
      await fs.writeFile(keyPath, generated.key, { mode: KEY_MODE });
      await tightenPermissions(keyPath, KEY_MODE);
      reused = false;
    }
    hosts.push({
      remote: name,
      host: compatHostOf(name),
      reused,
      certPath,
    });
  }

  return { dir: options.dir, caCertPath, caReused, hosts };
}

/** The outcome of the setup-time chain verification — chapter 11 C5. */
export interface ChainVerification {
  readonly ok: boolean;
  /** What failed and what to do next — actionable on FAIL (chapter 11 C5). */
  readonly message: string;
}

/**
 * Verify the chain end to end on the loopback: a one-shot TLS server serves the freshly
 * provisioned certificate on an ephemeral loopback port and the check connects to itself with
 * the *system* trust store — exactly what `gh` will do. PASS means the CA is trusted; FAIL
 * means the trust command has not been applied yet.
 */
export async function verifyCompatChain(options: {
  certPath: string;
  keyPath: string;
  host: string;
  /** Connect while presenting the CA explicitly — used by tests and by `--ca` checks. */
  caPath?: string;
}): Promise<ChainVerification> {
  const [cert, key, ca] = await Promise.all([
    fs.readFile(options.certPath, 'utf8'),
    fs.readFile(options.keyPath, 'utf8'),
    options.caPath === undefined ? Promise.resolve(undefined) : fs.readFile(options.caPath, 'utf8'),
  ]);
  const server = tls.createServer({ cert, key }, (socket) => {
    socket.end('ok\n');
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, COMPAT_LOOPBACK, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const address = server.address();
  const port = address !== null && typeof address === 'object' ? address.port : 0;
  try {
    await new Promise<void>((resolve, reject) => {
      const socket = tls.connect({
        host: COMPAT_LOOPBACK,
        port,
        // `servername` drives both SNI and the certificate check — the connection pins itself
        // to the loopback, so no hosts-file entry is needed for the verification.
        servername: options.host,
        ...(ca === undefined ? {} : { ca }),
      });
      socket.once('error', reject);
      // Flow the socket — a paused socket never reads the server's EOF and would never emit
      // `close`.
      socket.resume();
      socket.once('secureConnect', () => socket.end(''));
      socket.once('close', resolve);
    });
    return { ok: true, message: `TLS chain for ${options.host} validates.` };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      message:
        `TLS chain for ${options.host} does not validate against the system trust store ` +
        `(${reason}). Apply the trust command for "${options.certPath}"'s CA, then re-run.`,
    };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
