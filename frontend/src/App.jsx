import { Routes, Route } from 'react-router-dom';
import Layout from './components/layout/Layout.jsx';
import Landing from './pages/Landing.jsx';
import Campaigns from './pages/Campaigns.jsx';
import Explorer from './pages/Explorer.jsx';
import Verify from './pages/Verify.jsx';
import Auth from './pages/Auth.jsx';
import Dashboard from './pages/Dashboard.jsx';
import NotFound from './pages/NotFound.jsx';
import RequireAuth from './components/RequireAuth.jsx';

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Landing />} />
        <Route path="campaigns" element={<Campaigns />} />
        <Route path="explorer" element={<Explorer />} />
        <Route path="verify" element={<Verify />} />
        <Route path="login" element={<Auth mode="login" />} />
        <Route path="register" element={<Auth mode="register" />} />
        <Route path="dashboard" element={<RequireAuth><Dashboard /></RequireAuth>} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
