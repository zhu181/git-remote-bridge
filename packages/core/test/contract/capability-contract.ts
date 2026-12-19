/**
 * Capability-aware provider conformance — spec chapter 07 §7.5.
 *
 * The provider contract has two layers:
 *
 * - the universal contract of `provider-contract.ts`, which every host satisfies;
 * - the capability-aware layer below, which reads `capabilitiesFor(host)` and chooses the
 *   assertion for each capability row:
 *
 *   | descriptor                         | assertion                                      |
 *   | ---------------------------------- | ---------------------------------------------- |
 *   | `supported`                        | a positive fixture test                        |
 *   | `partial` + `whenUnsupported: 'degrade'` | success plus a documented degradation check |
 *   | `partial/unsupported` + `error`    | zero-request preflight rejection (and, when a  |
 *   |                                    | supported portion exists, its positive fixture)|
 *   | raw-only (`partial/unsupported` + `error`, no canonical operation) | raw escape hatch |
 *
 * Host slices register cases with `runCapabilityContract`, and can call the individual
 * `expect*` helpers directly for repository-feature or host-specific preflight cases.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// oxlint-disable-next-line no-restricted-imports -- core's own test may import core's own source
import {
  capabilitiesFor,
  type CapabilityDescriptor,
  type CapabilityId,
  type HostId,
  type HttpRequest,
  type RecordedExchange,
} from '../../src/index.js';

import { CONTRACT_REPOSITORY, type ContractContext } from './contract-expectations.js';
import {
  buildHarnessWithExchanges,
  buildScenarioHarness,
  type HarnessOptions,
  type ScenarioHarness,
} from '../support/harness.js';

/** How a capability row is exercised on a host — derived from the descriptor, never host names. */
export type CapabilityMode = 'supported' | 'degrade' | 'preflight';

/** Classify one capability row for a host from its static capability descriptor. */
export function capabilityModeFor(host: HostId, capability: CapabilityId): CapabilityMode {
  const descriptor = capabilitiesFor(host).features[capability];
  if (descriptor.support === 'supported') return 'supported';
  if (descriptor.support === 'partial' && descriptor.whenUnsupported === 'degrade') {
    return 'degrade';
  }
  return 'preflight';
}

/** Assert that a descriptor really documents a P·d degradation. */
export function assertDegradeDescriptor(descriptor: CapabilityDescriptor): void {
  assert.equal(descriptor.support, 'partial', 'a degrade case requires a partial descriptor');
  assert.equal(
    descriptor.whenUnsupported,
    'degrade',
    'a degrade case requires whenUnsupported: degrade',
  );
  assert.ok(
    typeof descriptor.note === 'string' && descriptor.note.trim().length > 0,
    'a degrade descriptor must document the dropped field or warning in its note',
  );
}

/** Options for fixture-backed capability assertions. */
export interface FixtureContractOptions extends HarnessOptions {
  /**
   * Inline exchanges for helper unit tests before a host fixture file exists. Normal contract
   * runs omit this and replay the fixture named by the scenario id.
   */
  exchanges?: RecordedExchange[];
}

/** Options for zero-request preflight assertions. */
export interface PreflightContractOptions extends HarnessOptions {
  /** Error codes accepted from the preflight rejection. */
  acceptedCodes?: readonly string[];
}

/** The context a capability-aware step receives. */
export interface CapabilityContractContext extends ContractContext {
  /** The static descriptor of the capability row under test. */
  descriptor: CapabilityDescriptor;
  /** The transport requests issued so far. */
  calls: HttpRequest[];
}

/** A step exercising a capability through the canonical Provider interface. */
export type CapabilityStep = (context: CapabilityContractContext) => Promise<void> | void;

/** A harness carrying only the host field, accepted by the runner. */
export interface CapabilityContractHarness {
  host: HostId;
}

/** The supported portion of a P·e capability that also has a positive fixture path. */
export interface SupportedPortionCase {
  scenario: string;
  positive: CapabilityStep;
  appliesTo?: (host: HostId) => boolean;
}

/** A raw-only capability row tested through the raw escape hatch. */
export interface RawOnlyCase {
  scenario: string;
  step: CapabilityStep;
  options?: FixtureContractOptions;
}

/** One capability-aware contract case consumed by `runCapabilityContract`. */
export interface CapabilityContractCase {
  capability: CapabilityId;
  /** Label shown in the test name; defaults to the capability id. */
  name?: string;
  /** The fixture scenario used by a positive or degrade case. */
  scenario?: string;
  /** The positive operation assertion. */
  positive?: CapabilityStep;
  /** For P·d, assert the documented dropped field/warning after the positive step. */
  degrade?: CapabilityStep;
  /** For P·e/U, the operation that must reject before any HTTP request. */
  preflight?: CapabilityStep;
  /** For P·e with a supported portion, the positive fixture of that portion. */
  supportedPortion?: SupportedPortionCase | readonly SupportedPortionCase[];
  /** For raw-only rows (e.g. mergeQueue), the raw escape-hatch assertion. */
  rawOnly?: RawOnlyCase;
  /** Restrict a case to hosts where it applies (explicitly skipped elsewhere). */
  appliesTo?: (host: HostId) => boolean;
  options?: FixtureContractOptions;
}

function harnessForScenario(
  host: HostId,
  scenario: string,
  options: FixtureContractOptions,
): ScenarioHarness {
  const { exchanges: inlineExchanges, ...harnessOptions } = options;
  if (inlineExchanges !== undefined) {
    return buildHarnessWithExchanges(host, inlineExchanges, harnessOptions);
  }
  return buildScenarioHarness(host, scenario, harnessOptions);
}

function contextFor(
  host: HostId,
  capability: CapabilityId,
  harness: ScenarioHarness,
): CapabilityContractContext {
  return {
    host,
    provider: harness.provider,
    calls: harness.calls,
    descriptor: capabilitiesFor(host).features[capability],
  };
}

/**
 * Assert a supported (or supported-portion) capability against its fixture: the step succeeds
 * through the canonical provider and at least one transport request was replayed.
 */
export async function expectPositiveFixture(
  host: HostId,
  capability: CapabilityId,
  scenario: string,
  step: CapabilityStep,
  options: FixtureContractOptions = {},
): Promise<void> {
  const harness = harnessForScenario(host, scenario, options);
  const context = contextFor(host, capability, harness);
  await step(context);
  assert.ok(
    context.calls.length > 0,
    `${capability} on ${host} must issue at least one request for ${scenario}`,
  );
}

/**
 * Assert a P·d capability: the operation succeeds through a fixture and the host's documented
 * degradation/drop warning is asserted by `assertDegradation`.
 */
export async function expectDegradeFixture(
  host: HostId,
  capability: CapabilityId,
  scenario: string,
  step: CapabilityStep,
  assertDegradation: CapabilityStep,
  options: FixtureContractOptions = {},
): Promise<void> {
  const descriptor = capabilitiesFor(host).features[capability];
  assertDegradeDescriptor(descriptor);
  assert.equal(
    typeof assertDegradation,
    'function',
    `${capability} on ${host} needs a documented degradation/warning assertion`,
  );
  const harness = harnessForScenario(host, scenario, options);
  const context = contextFor(host, capability, harness);
  await step(context);
  assert.ok(
    context.calls.length > 0,
    `${capability} on ${host} must issue at least one request for ${scenario}`,
  );
  await assertDegradation(context);
}

/**
 * Assert a P·e/U capability rejects before any transport request: zero calls, no ENOMATCH
 * fallback, and a `ValidationError`/`UnsupportedCapability`-style error code.
 */
export async function expectPreflightFailure(
  host: HostId,
  capability: CapabilityId,
  operation: CapabilityStep,
  options: PreflightContractOptions = {},
): Promise<Error> {
  const acceptedCodes = options.acceptedCodes ?? ['invalid_input', 'unsupported_capability'];
  const { acceptedCodes: _ignored, ...harnessOptions } = options;
  const harness = buildHarnessWithExchanges(host, [], harnessOptions);
  const context = contextFor(host, capability, harness);
  let caught: unknown;
  try {
    await operation(context);
  } catch (error) {
    caught = error;
  }
  assert.ok(
    caught instanceof Error,
    `${capability} on ${host} must reject before issuing an HTTP request`,
  );
  assert.equal(
    context.calls.length,
    0,
    `${capability} on ${host} must reject preflight with zero transport requests`,
  );
  const code = (caught as { code?: unknown }).code;
  assert.ok(
    typeof code === 'string' && acceptedCodes.includes(code),
    `${capability} on ${host} must fail with one of ${acceptedCodes.join(', ')}, got ${String(code)}`,
  );
  return caught;
}

/**
 * Assert the raw escape hatch of a scenario: build the harness with `includeRaw`, run the step,
 * and require at least one request. The step asserts the canonical raw envelope shape.
 */
export async function expectRawEscapeHatch(
  host: HostId,
  scenario: string,
  step: CapabilityStep,
  options: FixtureContractOptions = {},
): Promise<void> {
  const harness = harnessForScenario(host, scenario, { ...options, includeRaw: true });
  const context = contextFor(host, 'hostSideSearch', harness);
  await step(context);
  assert.ok(
    context.calls.length > 0,
    `the raw escape hatch of ${scenario} on ${host} must replay a request`,
  );
}

/** Assert the raw envelope carried by a canonical resource. */
export function expectRawEnvelope(
  host: HostId,
  raw: { host?: HostId; source?: string; payload?: unknown; fetchedAt?: string } | undefined,
): void {
  assert.ok(raw !== undefined, `the raw envelope of ${host} is missing`);
  assert.equal(raw.host, host);
  assert.ok(
    typeof raw.source === 'string' && raw.source.startsWith(`${host}.`),
    `the raw source must belong to ${host}, got ${String(raw.source)}`,
  );
  assert.ok(
    raw.payload !== null && typeof raw.payload === 'object',
    'the raw payload must be the parsed host object',
  );
  assert.equal(typeof raw.fetchedAt, 'string');
  assert.ok((raw.fetchedAt ?? '').length > 0, 'the raw envelope must carry fetchedAt');
}

/** Repository feature resolution captured by a contract step. */
export interface RepositoryFeatureResult {
  host: HostId;
  repo: string;
  features: { issues: boolean };
}

/**
 * Assert repository feature resolution from a repository GET fixture: either the feature is
 * statically true/false or it is read from the recorded repository payload.
 */
export async function expectRepositoryFeatureDetection(
  host: HostId,
  scenario: string,
  expectedIssues: boolean,
  options: FixtureContractOptions = {},
): Promise<void> {
  const harness = harnessForScenario(host, scenario, options);
  const features = await harness.provider.repositoryCapabilities(CONTRACT_REPOSITORY);
  assert.equal(features.host, host);
  assert.equal(features.repo, CONTRACT_REPOSITORY);
  assert.equal(features.features.issues, expectedIssues);
  assert.ok(
    harness.calls.length > 0,
    `repository feature detection on ${host} must replay its repository GET`,
  );
}

/**
 * Assert that an operation on a repository whose feature is disabled rejects with
 * `unsupported_capability` without issuing another transport request after the fixture's
 * repository GET.
 */
export async function expectRepositoryFeaturePreflightRejection(
  host: HostId,
  capability: CapabilityId,
  scenario: string,
  operation: CapabilityStep,
  options: FixtureContractOptions = {},
): Promise<Error> {
  const harness = harnessForScenario(host, scenario, options);
  const context = contextFor(host, capability, harness);
  const features = await harness.provider.repositoryCapabilities(CONTRACT_REPOSITORY);
  assert.equal(features.features.issues, false);
  const callsBefore = context.calls.length;
  let caught: unknown;
  try {
    await operation(context);
  } catch (error) {
    caught = error;
  }
  assert.ok(
    caught instanceof Error,
    `${capability} on ${host} must reject on a repository with the feature disabled`,
  );
  assert.equal(
    context.calls.length,
    callsBefore,
    `${capability} on ${host} must not issue further requests after feature detection`,
  );
  assert.equal((caught as { code?: unknown }).code, 'unsupported_capability');
  return caught;
}

/**
 * Register the capability-aware conformance tests of one host.
 *
 * Each case's mode is derived from `capabilitiesFor(host)`; the case supplies the operation
 * callback(s), so the same table can be reused by every host slice.
 */
export function runCapabilityContract(
  harness: CapabilityContractHarness,
  cases: readonly CapabilityContractCase[],
): void {
  const host = harness.host;
  describe(`the capability-aware conformance of ${host}`, () => {
    for (const spec of cases) {
      const label = spec.name ?? spec.capability;
      if (spec.appliesTo !== undefined && !spec.appliesTo(host)) {
        it(`${label} applies to ${host}`, { skip: `${label} does not apply to ${host}` }, () => {});
        continue;
      }
      if (spec.rawOnly !== undefined) {
        const rawOnly = spec.rawOnly;
        it(`${label}: behaves as a raw-only capability on ${host}`, async () => {
          const descriptor = capabilitiesFor(host).features[spec.capability];
          assert.notEqual(
            descriptor.support,
            'supported',
            `${capabilityLabel(spec)} is only raw-only when canonical support is absent`,
          );
          assert.equal(
            descriptor.whenUnsupported,
            'error',
            `${capabilityLabel(spec)} must reject canonical calls before HTTP`,
          );
          const options: FixtureContractOptions = {
            ...spec.options,
            ...rawOnly.options,
            includeRaw: true,
          };
          const fixtureHarness = harnessForScenario(host, rawOnly.scenario, options);
          const context = contextFor(host, spec.capability, fixtureHarness);
          await rawOnly.step(context);
          assert.ok(
            context.calls.length > 0,
            `${capabilityLabel(spec)} raw-only fixture must replay a request`,
          );
        });
        continue;
      }

      const mode = capabilityModeFor(host, spec.capability);
      if (mode === 'supported') {
        const scenario = spec.scenario;
        const positive = spec.positive;
        it(`${label}: succeeds on ${host}`, async () => {
          assert.ok(scenario !== undefined, `${capabilityLabel(spec)} on ${host} needs a scenario`);
          assert.ok(
            positive !== undefined,
            `${capabilityLabel(spec)} on ${host} needs a positive step`,
          );
          await expectPositiveFixture(
            host,
            spec.capability,
            scenario,
            positive,
            spec.options ?? {},
          );
        });
        continue;
      }

      if (mode === 'degrade') {
        const scenario = spec.scenario;
        const positive = spec.positive;
        const degrade = spec.degrade;
        it(`${label}: succeeds with a documented degradation on ${host}`, async () => {
          assert.ok(scenario !== undefined, `${capabilityLabel(spec)} on ${host} needs a scenario`);
          assert.ok(
            positive !== undefined,
            `${capabilityLabel(spec)} on ${host} needs a positive step`,
          );
          assert.ok(
            degrade !== undefined,
            `${capabilityLabel(spec)} on ${host} is partial+degrade and needs a degradation assertion`,
          );
          await expectDegradeFixture(
            host,
            spec.capability,
            scenario,
            positive,
            degrade,
            spec.options ?? {},
          );
        });
        continue;
      }

      const preflight = spec.preflight;
      it(`${label}: rejects preflight with zero requests on ${host}`, async () => {
        assert.ok(
          preflight !== undefined,
          `${capabilityLabel(spec)} on ${host} needs a preflight step`,
        );
        await expectPreflightFailure(host, spec.capability, preflight, spec.options ?? {});
      });

      const portions =
        spec.supportedPortion === undefined
          ? []
          : Array.isArray(spec.supportedPortion)
            ? spec.supportedPortion
            : [spec.supportedPortion];
      for (const portion of portions) {
        if (portion.appliesTo !== undefined && !portion.appliesTo(host)) continue;
        it(`${label}: supports its documented portion on ${host}`, async () => {
          await expectPositiveFixture(
            host,
            spec.capability,
            portion.scenario,
            portion.positive,
            spec.options ?? {},
          );
        });
      }
    }
  });
}

function capabilityLabel(spec: CapabilityContractCase): string {
  return spec.name ?? spec.capability;
}
