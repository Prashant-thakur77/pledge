#!/usr/bin/env node
import { text } from 'node:stream/consumers';
import { HELP, run } from './cli.ts';
import { TESTNET, connect } from './registry.ts';

const nobody = process.stdin.isTTY && process.argv.length < 3;
process.exitCode = nobody
  ? (console.log(HELP), 0)
  : await run(process.argv.slice(2), () => text(process.stdin), connect(TESTNET), console.log);
