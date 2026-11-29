#!/usr/bin/env node
/**
 * The `grb` launcher — it runs the CLI and sets the exit code of the process.
 */

import { runCli } from './cli.js';

process.exitCode = await runCli(process.argv.slice(2));
