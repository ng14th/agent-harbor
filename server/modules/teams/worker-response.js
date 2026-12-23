import schema from '../../../conversation-team/worker-response.schema.json' with { type:'json' };
import { providerResponseRoute } from './provider-response.js';

const placeholder = (key, spec) => spec.type === 'array' ? [`{{${key}Item}}`] : `{{${key}}}`;
// These are alternative complete flat objects, not fields of an envelope.
export function compactWorkerShape() {
  const examples = schema.allOf.flatMap(rule => {
    const type = rule.if.properties.action;
    return (type.enum || [type.const]).map(action => ({
      action, taskId:'{{taskId}}',
      ...Object.fromEntries(rule.then.required.map(key => [key, placeholder(key, schema.properties[key])])),
    }));
  });
  const expected = schema.properties.action.enum;
  if (examples.length !== expected.length || new Set(examples.map(row=>row.action)).size !== expected.length || expected.some(action=>!examples.some(row=>row.action===action))) throw new Error('Incomplete Worker response shape.');
  return examples;
}
export function workerResponseBlock(job,member) {
  // Action-specific schemas are not supported consistently on persistent
  // native Worker connections; keep their current execution/approval mode.
  if(providerResponseRoute(member,false)!=='replace')throw new Error('Worker requires inline response shape.');
  return {
    instruction:job.promptLanguage==='en'
      ? 'Return exactly ONE flat JSON object using one example from shape, never the shape array or a common/actions wrapper. Replace placeholders with actual values; taskId must equal currentTurn.expectedTaskId. All shown fields required; use [] when no evidence/checks/limitations. report=completed, failed=incomplete, consult_leader=advice, request_privileged=admin review. No extra fields/text or self-acceptance.'
      : 'Chỉ trả đúng MỘT đối tượng JSON phẳng theo một mẫu trong shape, không trả mảng shape hoặc bọc common/actions. Thay placeholder bằng giá trị thực tế; taskId phải bằng currentTurn.expectedTaskId. Bắt buộc các trường trong mẫu; dùng [] nếu không có bằng chứng/kiểm tra/giới hạn. report=hoàn tất, failed=chưa hoàn tất, consult_leader=tham vấn, request_privileged=xin xét quyền quản trị. Không thêm trường/văn bản hoặc tự nghiệm thu.',
    shape:compactWorkerShape(),
  };
}
