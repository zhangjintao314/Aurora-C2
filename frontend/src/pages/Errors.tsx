import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';

export function AccessDeniedPage({ requiredLabel }: { requiredLabel: string }) {
  return (
    <div className="page">
      <div className="state-page card">
        <span className="state-page-icon" aria-hidden="true">
          <Icon name="lock" size={28} />
        </span>
        <span className="eyebrow">Access restricted</span>
        <h1>You don't have access to this area</h1>
        <p>This section requires {requiredLabel.toLowerCase()}. Your account does not include that permission.</p>
        <Link to="/dashboard" className="btn btn-primary">
          Back to dashboard
        </Link>
      </div>
    </div>
  );
}

export function NotFoundPage() {
  return (
    <div className="page">
      <div className="state-page card">
        <span className="state-page-icon" aria-hidden="true">
          <Icon name="search" size={28} />
        </span>
        <span className="eyebrow">404</span>
        <h1>Page not found</h1>
        <p>The page you requested does not exist, or it may have moved.</p>
        <Link to="/dashboard" className="btn btn-primary">
          Back to dashboard
        </Link>
      </div>
    </div>
  );
}
