import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import { toolInstalled } from '../../src/server/LinkAudio';

const dir = mkdtempSync(join(tmpdir(), 'music-dog-tools-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const script = (name: string, body: string) => {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
};

it('keeps a tool that is only slow to start, as on a busy disk after a reboot', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(toolInstalled(script('slow', 'exec sleep 5'), '--version', 100)).toBe(true);
  expect(warn).toHaveBeenCalledOnce();
  warn.mockRestore();
});

it('tells working, broken and missing tools apart', () => {
  expect(toolInstalled(script('good', 'exit 0'), '--version')).toBe(true);
  expect(toolInstalled(script('broken', 'exit 1'), '--version')).toBe(false);
  expect(toolInstalled(join(dir, 'missing'), '--version')).toBe(false);
});
