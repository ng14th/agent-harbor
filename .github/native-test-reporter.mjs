import { relative } from 'node:path';

const escape = value => String(value).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
export default async function* report(source) {
  for await (const event of source) {
    if (event.type !== 'test:fail') continue;
    const { file, line = 1, name, details } = event.data;
    const path = file ? relative(process.cwd(), file).replace(/\\/g, '/') : 'test/native-runtime.test.js';
    const error = details?.error?.cause || details?.error;
    yield `::error file=${escape(path)},line=${line}::${escape((name + '\n' + (error?.stack || error || '')).slice(0, 8000))}\n`;
  }
}
