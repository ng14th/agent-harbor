import configuration from '../../../conversation-team/provider-response.json' with { type: 'json' };

// 'send': use an enforced provider transport schema, omit the prompt block.
// 'replace': put the compact response shape in the prompt. ACP/HTTPS and
// unstructured Worker turns do not have a transport output schema.
const supported = new Set(['codex','claude']);
export function validateProviderResponseConfig(config) {
  const providers=['codex','claude','antigravity','api'];
  if (!config || typeof config!=='object' || Object.keys(config).length!==providers.length ||
      providers.some(provider=>!Object.hasOwn(config,provider) || !['send','replace'].includes(config[provider]?.response) ||
        Object.keys(config[provider]).length!==1 ||
        config[provider].response==='send' && !supported.has(provider))) {
    throw new Error('Invalid provider response routing: send requires a supported structured CLI transport.');
  }
  return config;
}
export const providerResponseConfig = Object.freeze(Object.fromEntries(
  Object.entries(validateProviderResponseConfig(configuration)).map(([key,value])=>[key,Object.freeze({...value})])
));
export function providerResponseRoute(member, structured) {
  if (!structured) return 'replace';
  if(member.connectionMode==='api')return providerResponseConfig.api.response;
  const provider=member.provider||'codex', key=provider==='gemini'?'antigravity':provider;
  return Object.hasOwn(providerResponseConfig,key)?providerResponseConfig[key].response:'replace';
}

export function providerTransportSchema(member, structured, schema) {
  if(providerResponseRoute(member,structured)!=='send')return undefined;
  if(!schema||typeof schema!=='object'||Array.isArray(schema))throw new Error('Missing structured transport response schema.');
  return schema;
}
