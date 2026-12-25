import { matchesAgentName } from '../../components/agent-search.js';

// Keep the catalog order for non-leaders. A selected leader moves to the
// first visible card without changing the underlying membership or permissions.
export function orderedTeamAgents(agents = [], leaderId) {
  return [...agents.filter(agent => agent.id === leaderId), ...agents.filter(agent => agent.id !== leaderId)];
}

export function filterTeamAgents(agents, leaderId, query = '', provider = 'all') {
  return orderedTeamAgents(agents, leaderId).filter(agent =>
    (provider === 'all' || agent.provider === provider) && matchesAgentName(String(agent.name || ''), query));
}
