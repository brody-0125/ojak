// 명령마다 받는 인자와 옵션. 도움말도 여기서 만든다. 적지 않은 옵션이나 잘못된 값은 명령을 실행하기 전에 알린다.
import { parseArgs } from 'node:util';
import { fail } from './fail.js';
import { didYouMean } from './discovery/near.js';
import { VERSION } from './version.js';

// 옵션은 [값의 종류, 설명]이다. 종류는 flag(값 없음), text, number(1 이상의 정수), 또는 고를 수 있는 값의 목록이다.
const ENV = { env: ['text', 'Deployment environment, as named in deployGate of policy.yaml'] };
const ENV_OR_PROD = { env: ['text', `${ENV.env[1]}. Defaults to prod`] };
const JSON_OUT = { json: ['flag', 'Print the result as JSON'] };
const SERVICE = { service: ['text', 'Your service. Optional inside a project folder'] };
const LOCAL = { local: ['flag', 'Generate from the specs in this repository instead of the registry'] };

/** usage의 첫 줄에서 명령 이름 뒤에 오는 부분, 인자의 최대 개수, 옵션 */
const command = (summary, usage = '', args = 0, options = {}) => ({ summary, usage, args, options });
const GROUPS = {
  'Get started': {
    login: command('Log in with your account', '[--device]', 0, { device: ['flag', 'Log in with a browser on another device when this computer has none (SSH and so on)'] }),
    status: command('Check the login, the servers and the settings of this project', '[--json]', 0, JSON_OUT),
    init: command('Set up ojak in a project', '[--service <name>] [--output <folder>] [--package <base package>] | --refresh', 0, { refresh: ['flag', 'Update only the ojak rules in AGENTS.md, the commit hook and the schema of ojak.yaml to this version'], service: ['text', 'Service name. Defaults to the repository name of origin, or the folder name'], output: ['text', 'Folder or module for the generated code. By default, the module of outgoing adapters such as infrastructure'], package: ['text', 'Base package for Java or Kotlin'] }),
    mcp: command('Run the MCP server used by coding agents', '[--http [--port 8770] [--host <address>]]', 0, { http: ['flag', 'Run as an HTTP server shared by several people'], port: ['number', 'Port of the HTTP server'], host: ['text', 'Address the HTTP server listens on'] }),
  },
  'Browse contracts': {
    search: command('Find APIs and events of other services', '[word...] [--any word,word]... [--outline] [--caller <service>] [--kind rest|event|graphql] [--owner <service>] [--limit <n>] [--offset <n>] [--json]', Infinity, { any: ['list', 'Synonyms for one need, separated by commas. Repeat it for each need'], outline: ['flag', 'List the name and summary of every API and event'], caller: ['text', 'Service that would call. Shows whether it can and already does'], kind: [['rest', 'event', 'graphql'], 'Kind of contract'], owner: ['text', 'Owning service'], limit: ['number', 'Maximum number of results. 20, or 8 for each --any'], offset: ['number', 'Number of results to skip'], ...JSON_OUT }),
    show: command('Show the spec of one API or event', '<contract> [operationId] [--caller <service> [--fields name,skus[].price]] [--version <version> | --proposal <proposal>] [--versions] [--json]', 2, { caller: ['text', 'Your service. Shows the command that adds this API'], fields: ['text', 'Response fields you will read, separated by commas'], version: ['text', 'Version to show. Defaults to the latest'], proposal: ['text', 'Name of a proposal in review. Shows its newest revision'], versions: ['flag', 'List the versions only, with the reason and the account of allowed breaking changes'], ...JSON_OUT }),
    users: command('Find the services that use a contract', '<contract> [operationId] [--fields skus[].price] [--env prod] [--json]', 2, { fields: ['text', 'Show only the services that read these fields, separated by commas, to see whether they can be removed'], ...ENV_OR_PROD, ...JSON_OUT }),
    diff: command('Compare two versions of a contract', '<contract> [--from <version>] [--to <version>] [--caller <service>] [--json]', 1, { from: ['text', 'Version the code was generated from. Defaults to the version in ojak.lock.json of --caller, or of the service in this folder'], to: ['text', 'Version of the deployed service. Defaults to the latest'], caller: ['text', 'Your service. Shows only meaning changes in what it uses'], ...JSON_OUT }),
  },
  'Connect to other services': {
    add: command('Generate code that calls the API of another service', '<service>-api [--service <your service>] [--operations a,b] [--fields name,skus[].price] [--proposal <proposal> | --local]', 1, { ...SERVICE, operations: ['text', 'operationIds to use, separated by commas'], fields: ['text', 'Response fields to use, separated by commas, or all'], proposal: ['text', 'Name of a proposal that is not merged yet'], ...LOCAL }),
    fields: command('Show the used fields and write them to ojak.yaml', '<contract> [operationId] [--only name,skus[].price | --except imageUrl | --all] [--service <your service>] [--local]', 2, { ...LOCAL, only: ['text', 'Fields you use, separated by commas'], except: ['text', 'Fields you do not use. The rest are written as a list'], all: ['flag', 'Declare that all fields are used'], ...SERVICE }),
    update: command('Regenerate code with new contract versions', '[service|all] [--proposal <proposal> | --local]', 1, { proposal: ['text', 'Name of a proposal that is not merged yet'], ...LOCAL }),
    request: command('Draft a spec that requests a new topic or an event subscription', 'topic <topic> [--service <service>] [--format protobuf|json] --key <field> --purpose <purpose> [--days 7] [--team <owning team>]\n       ojak request subscribe <topic> [--service <service>] [--purpose <reason>] [--team <owning team>] [--fields name,lines[].skuId]', 2, { fields: ['text', 'Event fields to use when subscribing, separated by commas'], service: ['text', 'Service that owns or subscribes to the topic'], format: [['protobuf', 'json'], 'Message format. Defaults to protobuf'], key: ['text', 'Field that decides the ordering'], purpose: ['text', 'Purpose of the topic or reason for subscribing'], days: ['number', 'Retention in days'], team: ['text', 'Owning team'] }),
    'send-event': command('Send one example event to Kafka on this computer, to try code that receives it', '<event> [--data <file>|-]', 1, { data: ['text', 'JSON file with the event to send, or - to read it from standard input. Without it, the example of the contract is sent'] }),
    mock: command('Set up a mock server that answers with the examples in the specs, or list its addresses', '[--proposal <proposal>] | --list [--service <your service>] [--proposal <proposal>]', 0, { list: ['flag', 'Show the addresses your service needs as environment variables. Registers nothing'], ...SERVICE, proposal: ['text', 'Name of a proposal that is not merged yet'] }),
  },
  'Change contracts': {
    'seal-contracts': command('Record the staged code-first contract bytes and source revision after export'),
    propose: command('Propose a new spec', '<proposal> [--url <MR address>] | <proposal> --withdraw', 1, { url: ['text', 'Address of the MR that reviews the proposal'], withdraw: ['flag', 'Withdraw a proposal that will not be merged. Proposing the same name again reopens it'] }),
    proposals: command('List proposals and their review status', '[--json]', 0, JSON_OUT),
    approval: command('Check that a proposal MR has the required approvals (for CI)'),
    lint: command('Check the delivery rules and privacy rules', '[--json]', 0, JSON_OUT),
    check: command('Check the spec rules and the generated code together', '[service|all]', 1),
    impact: command('Find services broken by the contracts you changed', '[--env prod] [--judgments <file>] [--json] | --guide', 0, { ...ENV_OR_PROD, guide: ['flag', 'Show how to judge meaning changes'], judgments: ['text', 'File with judgments about meaning changes, shown with the result'], ...JSON_OUT }),
    'contract-test': command('Test that a running service answers as its spec says', '<service> --endpoint <address> [--caller <service>] [--operations a,b] [--with orderId=value,...] [--local]', 1, { endpoint: ['text', 'Address of the service under test'], caller: ['text', 'Service to call as. Requests use its development key, or OJAK_SERVICE_KEY if set'], operations: ['text', 'operationIds to test, separated by commas'], with: ['text', 'Values to put in requests, separated by commas'], local: ['flag', 'Test with the spec in this repository, sent from this computer without the mock server. Saves no result'] }),
  },
  'Deploy and operate': {
    publish: command('Publish contracts to the registry', '[--allow-breaking <contract> --reason <text>]', 0, { 'allow-breaking': ['text', 'One contract to publish without applying the compatibility rules'], reason: ['text', 'Why the breaking change is allowed. Saved with the version and shown by ojak show --versions'] }),
    'can-i-deploy': command('Check recorded integrations and the deployment policy', '[service] --env <environment> [--json]', 1, { ...ENV, ...JSON_OUT }),
    'record-deploy': command('Record the deployed contract versions', '<service|all> --env <environment> [--revision <revision>] [--rolling]', 1, { ...ENV, revision: ['text', 'Revision of the deployed code, such as a commit. Defaults to local'], rolling: ['flag', 'Record at the start of a deployment and keep the previous version too'] }),
    retire: command('Remove an earlier version that no longer runs from the record', '<service> --env <environment> --revision <revision>', 1, { ...ENV, revision: ['text', 'Revision that no longer runs'] }),
    topics: command('Review and apply changes to topics and grants', '[plan] [--quiet] | apply [--plan <hash>] [--revoke] [--quiet]', 1, { plan: ['text', 'With apply, the hash that ojak topics printed. Applies nothing if the plan has changed since. Required with --revoke'], revoke: ['flag', 'With apply, also revoke grants that are not in the specs'], quiet: ['flag', 'Print counts only, without listing the changes'] }),
    usage: command('Find undeclared use', '[--lookback 1h]', 0, { lookback: ['text', 'Period to check, such as 30m, 1h or 1d'] }),
    'data-contracts': command('Publish data contracts, or check that real messages match them', 'publish | check [--sample 200]', 1, { sample: ['number', 'Number of recent messages to check in each partition'] }),
    portal: command('Run Kkamagwi, the portal server', '[--port 3100] [--host <address>]', 0, { port: ['number', 'Port of the server'], host: ['text', 'Address the server listens on. The server does not ask for a login, so keep the default behind Kkachi, the authentication proxy'] }),
  },
  'Other commands': {
    logout: command('Delete the login saved on this computer'),
    pull: command('Save the content of a published contract to a file', '<contract> <file>', 2),
    sync: command('Bring the Protobuf copies in AsyncAPI documents up to date with the originals'),
  },
};
export const COMMANDS = Object.assign({}, ...Object.values(GROUPS));

/** 한글은 두 칸을 차지한다. */
const pad = (text, width) => text + ' '.repeat(Math.max(1, width - [...text].reduce((n, c) => n + (c > '\u1100' ? 2 : 1), 0)));
export const usage = (name) => `Usage: ojak ${name}${COMMANDS[name].usage && ` ${COMMANDS[name].usage}`}`;
export const HELP = `Usage: ojak <command> [options]

${Object.entries(GROUPS).map(([title, list]) => `${title}\n${Object.entries(list).map(([name, c]) => `  ${name.padEnd(17)}${c.summary}`).join('\n')}`).join('\n')}

Exit codes: 0 success, 1 the check found a problem, 2 the command could not run, 75 skipped because a newer commit exists.

Arguments and options of a command: ojak <command> --help
Version of ojak: ojak --version`;

function helpOf(name) {
  const c = COMMANDS[name], options = Object.entries(c.options);
  const value = (type) => (type === 'flag' ? '' : type === 'number' ? ' <number>' : Array.isArray(type) ? ` ${type.join('|')}` : ' <value>');
  return `${c.summary}.\n\n${usage(name)}${options.length ? `\n\nOptions\n${options.map(([o, [type, text]]) => `  ${pad(`--${o}${value(type)}`, 30)}${text}`).join('\n')}` : ''}`;
}

function valueOf(name, option, type, { value, inlineValue }) {
  if (type === 'flag') return value === undefined ? true : fail(`--${option} takes no value: --${option}=${value}`);
  // 값을 빠뜨리면 다음 옵션이 값으로 들어온다. 정말로 --로 시작하는 값은 =로 붙여 적는다.
  if (!value || (!inlineValue && value.startsWith('--'))) fail(`Give a value for --${option}\n${usage(name)}`);
  if (option === 'port' && Number(value) > 65535) fail(`--port takes a number from 1 to 65535: ${value}`);
  if (type === 'number') return /^[1-9]\d*$/.test(value) ? Number(value) : fail(`--${option} takes a whole number of 1 or more: ${value}`);
  if (Array.isArray(type) && !type.includes(value)) fail(`--${option} takes one of ${type.join(', ')}: ${value}`);
  return value;
}

/** 가까운 명령이 있으면 그것만 알리고, 없으면 전체 도움말을 보여 준다. */
function unknownCommand(name) {
  const near = didYouMean(name, Object.keys(COMMANDS));
  return fail(`Unknown command: ${name}.${near || `\n\n${HELP}`}${near && ' To see every command, run ojak --help'}`);
}

/** 실행할 명령과 인자, 옵션을 돌려준다. 도움말을 요청했으면 help에 출력할 글이 들어 있다. */
export function read(argv) {
  const [name, ...rest] = argv;
  if (!name || name === '--help' || name === '-h') return { help: HELP };
  if (['--version', '-v', 'version'].includes(name)) return { help: VERSION };
  if (name === 'help') return { help: !rest.length ? HELP : Object.hasOwn(COMMANDS, rest[0]) ? helpOf(rest[0]) : unknownCommand(rest[0]) };
  if (!Object.hasOwn(COMMANDS, name)) unknownCommand(name);
  const known = COMMANDS[name].options;
  const { tokens } = parseArgs({ args: rest, strict: false, allowPositionals: true, tokens: true, options: Object.fromEntries(Object.entries(known).map(([o, [type]]) => [o, { type: type === 'flag' ? 'boolean' : 'string' }])) });
  if (tokens.some((t) => t.kind === 'option' && ['help', 'h'].includes(t.name))) return { help: helpOf(name) };
  const options = {}, args = [];
  for (const t of tokens) {
    if (t.kind === 'positional') args.push(t.value || undefined); // 빈 값은 적지 않은 것으로 본다.
    if (t.kind !== 'option') continue;
    if (!t.rawName.startsWith('--') || !Object.hasOwn(known, t.name)) fail(`ojak ${name} has no such option: ${t.rawName}. ${Object.keys(known).length ? `Available options: ${Object.keys(known).map((o) => `--${o}`).join(', ')}` : 'This command has no options'}`);
    if (known[t.name][0] === 'list') { (options[t.name] ??= []).push(valueOf(name, t.name, 'text', t)); continue; }
    if (Object.hasOwn(options, t.name)) fail(`The same option is given twice: --${t.name}`);
    options[t.name] = valueOf(name, t.name, known[t.name][0], t);
  }
  if (args.length > COMMANDS[name].args) fail(`Unused arguments: ${args.slice(COMMANDS[name].args).join(' ')}\n${usage(name)}`);
  return { name, args, options };
}
