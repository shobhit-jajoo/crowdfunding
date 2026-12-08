import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

// Frontend route guard. NOTE: this is UX only — the backend independently enforces auth and roles.
export default function RequireAuth({ roles, children }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <div className="grid min-h-[50vh] place-items-center text-muted">Loading…</div>;
  }
  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }
  if (roles && !roles.includes(user.role)) {
    return (
      <div className="grid min-h-[50vh] place-items-center px-6 text-center">
        <div>
          <h1 className="font-display text-2xl font-semibold">Not authorized</h1>
          <p className="mt-2 text-muted">Your role ({user.role}) can't access this page.</p>
        </div>
      </div>
    );
  }
  return children;
}
