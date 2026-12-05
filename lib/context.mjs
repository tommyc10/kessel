import path from 'node:path';
import { findRoot, loadConfig, paths } from './config.mjs';

// Everything a command needs about the home repository: the one kessel runs in and keeps run state in.
export function context(cwd = process.cwd()) {
  const root = findRoot(cwd);
  return { root, name: path.basename(root), cfg: loadConfig(root), paths: paths(root) };
}
