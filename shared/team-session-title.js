export function teamFirstQuestion(run) {
  return run.firstQuestion || run.messages?.find(message => message.kind === 'task')?.text || run.prompt || run.name;
}

export function teamSessionTitle(run) {
  return run.name || teamFirstQuestion(run);
}
