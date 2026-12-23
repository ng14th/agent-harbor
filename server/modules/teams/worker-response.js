import schema from '../../../conversation-team/worker-response.schema.json' with { type:'json' };
import { providerResponseRoute } from './provider-response.js';

const typeShape = spec => spec.type==='array' ? [typeShape(spec.items)] : spec.type;
// Keep the action-specific required fields synchronized with the standalone
// JSON Schema without copying allOf/if/then boilerplate to every Worker.
export function compactWorkerShape() {
  const common=Object.fromEntries(schema.required.filter(key=>key!=='action').map(key=>[key,typeShape(schema.properties[key])]));
  const actions=schema.allOf.map(rule=>{
    const type=rule.if.properties.action;
    return {action:type.enum||type.const,...Object.fromEntries(rule.then.required.map(key=>[key,typeShape(schema.properties[key])]))};
  });
  const covered=actions.flatMap(row=>Array.isArray(row.action)?row.action:[row.action]);
  const expected=schema.properties.action.enum;
  if(covered.length!==expected.length||new Set(covered).size!==expected.length||expected.some(action=>!covered.includes(action)))throw new Error('Incomplete Worker response shape.');
  return {common,actions};
}
export function workerResponseBlock(job,member) {
  // Workers remain unstructured native turns (no plan mode or transport schema).
  if(providerResponseRoute(member,false)!=='replace')throw new Error('Worker requires inline response shape.');
  return {
    instruction:job.promptLanguage==='en'
      ? 'Return one JSON only: common fields (assigned taskId) and exactly one action shape; all listed fields required; action array means choose one. report=completed, failed=incomplete, consult_leader=advice, request_privileged=admin review. Never self-accept or copy input.'
      : 'Chỉ trả một JSON: trường common (taskId được giao) và đúng một shape action; các trường liệt kê đều bắt buộc, mảng action chọn một. report=hoàn tất, failed=chưa hoàn tất, consult_leader=tham vấn, request_privileged=xin xét quyền quản trị. Không tự nghiệm thu hoặc chép lại đầu vào.',
    shape:compactWorkerShape(),
  };
}
