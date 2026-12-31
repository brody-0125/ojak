import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fail } from './fail.js';
import { isMap } from './settings.js';
import { readYaml } from './yamldoc.js';

const FILE = 'ojak.workspace.yaml';
const problem = (where, message) => fail(`${FILE}: ${where} ${message}`);
const entries = (value, where) => {
  if (!isMap(value)) problem(where, 'must be a map');
  return Object.keys(value).sort().map((key) => [key, value[key]]);
};
const allowed = (value, keys, where) => {
  const unknown = Object.keys(value).filter((key) => !keys.includes(key));
  if (unknown.length) problem(where, `has unknown entries: ${unknown.join(', ')}`);
};

/** Optional topology metadata; service manifests still own contracts and generated files. */
export function workspaceOf(root, projects, namePattern) {
  const file = resolve(root, FILE);
  if (!existsSync(file)) return undefined;
  const doc = readYaml(readFileSync(file, 'utf8'), FILE);
  if (!isMap(doc)) problem('The file', 'must be a map');
  allowed(doc, ['apps', 'libraries', 'buildOnly'], 'The file');

  const base = realpathSync(root), ids = new Set(), mapped = new Map();
  const local = new Map(projects.filter((p) => !p.external).map((p) => [p.file, p]));
  const declared = new Set();
  const name = (id, where) => {
    if (typeof id !== 'string' || !namePattern.test(id)) problem(where, 'must be a name of letters, digits, dots and hyphens');
    return id;
  };
  const identify = (id, where) => {
    name(id, where);
    if (ids.has(id)) problem(where, 'is already declared');
    ids.add(id);
  };
  const path = (value, where, kind) => {
    if (typeof value !== 'string' || !value || value !== value.trim() || isAbsolute(value) || value.includes('\\') || value.split('/').includes('..')) {
      problem(where, 'must be a repository-relative path');
    }
    const absolute = resolve(base, value);
    if (!existsSync(absolute) || !(kind === 'file' ? statSync(absolute).isFile() : statSync(absolute).isDirectory())) {
      problem(where, `must point to an existing ${kind}: ${value}`);
    }
    const actual = realpathSync(absolute);
    if (actual !== base && !actual.startsWith(base + sep)) problem(where, 'must stay inside the repository');
    const normalized = relative(base, absolute) || '.';
    if (actual !== absolute) problem(where, `must use the physical repository-relative path, not a linked alias: ${value}`);
    return normalized.split(sep).join('/');
  };
  const claim = (directory, id) => {
    if (mapped.has(directory)) problem(directory, `is already mapped to ${mapped.get(directory)}, not ${id}`);
    mapped.set(directory, id);
    return directory;
  };
  const apps = entries(doc.apps, 'apps').map(([id, config]) => {
    const where = `apps.${id}`;
    identify(id, where);
    if (!isMap(config)) problem(where, 'must be a map');
    allowed(config, ['manifest', 'modules', 'deploymentUnit'], where);
    const manifest = path(config.manifest, `${where}.manifest`, 'file');
    const project = local.get(manifest);
    if (!project) problem(where, `must refer to a discovered local ojak.yaml: ${manifest}`);
    if (project.name !== id) problem(where, `names an existing manifest for ${project.name}, not ${id}`);
    declared.add(id);
    const directory = claim(dirname(manifest), id);
    const modules = config.modules === undefined ? [] : config.modules;
    if (!Array.isArray(modules)) problem(`${where}.modules`, 'must be a list of directories');
    const directories = modules.map((value) => claim(path(value, `${where}.modules`, 'directory'), id)).sort();
    return { id, manifest, directory, modules: directories, deploymentUnit: name(config.deploymentUnit === undefined ? id : config.deploymentUnit, `${where}.deploymentUnit`) };
  });
  const omitted = [...local.values()].filter((p) => !declared.has(p.name)).map((p) => p.name).sort();
  if (omitted.length) problem(omitted.join(', '), 'not listed in apps');

  const other = (key) => entries(doc[key] === undefined ? {} : doc[key], key).map(([id, value]) => {
    const where = `${key}.${id}`;
    identify(id, where);
    return { id, directory: claim(path(value, where, 'directory'), id) };
  });
  return { apps, libraries: other('libraries'), buildOnly: other('buildOnly') };
}

/** Return one inferred app ID, or undefined for a workspace-wide command. */
export function workspaceTarget(root, workspace, dir, { checking = false } = {}) {
  const location = relative(realpathSync(root), realpathSync(dir)).split(sep).join('/');
  // At the root (or when OJAK_ROOT was set from outside) preserve workspace-wide commands.
  if (!location || location === '..' || location.startsWith('../') || isAbsolute(location)) return undefined;
  const inside = (directory) => directory === '.' || location === directory || location.startsWith(directory + '/');
  const apps = workspace.apps.filter((app) => [app.directory, ...app.modules].some(inside)).map((app) => app.id);
  const shared = [...workspace.libraries, ...workspace.buildOnly].some((entry) => inside(entry.directory));
  if (apps.length === 1 && !shared) return apps[0];
  if (checking && apps.length <= 1) return undefined;
  const candidates = (apps.length > 1 ? apps : workspace.apps.map((app) => app.id)).join(', ');
  fail(`Cannot select one app from ${location}. Specify an app or all. Available apps: ${candidates || '(none)'}`);
}

/** Suggest a single-app update. A positional "all" would select the entire workspace. */
export function updateHint(service, flags = '') {
  const suffix = flags ? ' ' + flags : '';
  return service === 'all'
    ? `ojak update${suffix} from a directory that selects only the service named "all"`
    : `ojak update ${service}${suffix}`;
}
