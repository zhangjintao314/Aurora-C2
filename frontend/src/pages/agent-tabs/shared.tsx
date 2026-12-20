import type { ReactNode } from 'react';
import { Callout } from '../../components/ui';
import type { Agent } from '../../types';

export interface AgentTabProps {
  agent: Agent;
  canOperate: boolean;
}

export function TabHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="tab-header">
      <div className="tab-header-copy">
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="tab-header-actions">{actions}</div>}
    </div>
  );
}

export function ReadOnlyNotice({ children }: { children?: ReactNode }) {
  return (
    <Callout tone="info" title="Operator access required">
      {children ?? 'This workspace sends commands to the agent. Your role is read-only.'}
    </Callout>
  );
}
