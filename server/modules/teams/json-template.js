// Fill only template nodes, not the supplied values. In particular a user
// Markdown string containing {{...}} is literal data, not another template.
export function renderJsonTemplate(template, values) {
  const wholePlaceholder = /^\{\{([A-Za-z][A-Za-z0-9_]*)\}\}$/;
  const isObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
  // A reserved descriptor is source documentation plus a typed value slot.
  // Never traverse its example fields: they are not additional template
  // variables, and never enter the rendered prompt.
  function descriptor(node) {
    if(node.$template!=='value'||!['object','array'].includes(node.type)||
      typeof node.value!=='string'||!wholePlaceholder.test(node.value)||
      !isObject(node.type==='array'?node.items:node.object))throw new Error('Invalid JSON template descriptor.');
    const result=fill(node.value);
    if(node.type==='array'?!Array.isArray(result):!isObject(result))throw new Error('Wrong JSON template value type: '+node.value+' expects '+node.type);
    if(node.itemType!==undefined){
      if(node.type!=='array'||!['object','string','number','boolean','array'].includes(node.itemType))throw new Error('Invalid JSON template item type.');
      if(result.some(item=>node.itemType==='object'?!isObject(item):node.itemType==='array'?!Array.isArray(item):typeof item!==node.itemType))
        throw new Error('Wrong JSON template array item type: '+node.value+' expects '+node.itemType);
    }
    return result;
  }
  function fill(node) {
    if (typeof node === 'string') {
      const placeholder = wholePlaceholder.exec(node);
      if (placeholder) {
        const name = placeholder[1];
        if (!Object.hasOwn(values, name) || values[name] === undefined) throw new Error('Missing JSON template value: ' + name);
        return structuredClone(values[name]);
      }
      if (/\{\{|\}\}/.test(node)) throw new Error('JSON placeholders must occupy a whole value.');
      return node;
    }
    if (Array.isArray(node)) return node.map(fill);
    if (isObject(node)&&Object.hasOwn(node,'$template')) return descriptor(node);
    if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node).map(([key,value])=>{
      if (/\{\{|\}\}/.test(key)) throw new Error('JSON template keys must be static.');
      return [key,fill(value)];
    }));
    return node;
  }
  return fill(template);
}
