import { Routes, Route } from 'react-router-dom';
import Layout from './components/layout/Layout.jsx';
import Landing from './pages/Landing.jsx';
import Campaigns from './pages/Campaigns.jsx';
import CampaignDetail from './pages/CampaignDetail.jsx';
import CampaignForm from './pages/CampaignForm.jsx';
import Explorer from './pages/Explorer.jsx';
import Verify from './pages/Verify.jsx';
import Auth from './pages/Auth.jsx';
import Dashboard from './pages/Dashboard.jsx';
import AdminQueue from './pages/AdminQueue.jsx';
import NotFound from './pages/NotFound.jsx';
import Security from './pages/Security.jsx';
import Oversight from './pages/Oversight.jsx';
import RequireAuth from './components/RequireAuth.jsx';
import VerifyEmail from './pages/VerifyEmail.jsx';
import Privacy from './pages/Privacy.jsx';

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Landing />} />
        <Route path="campaigns" element={<Campaigns />} />
        <Route path="campaigns/new" element={<RequireAuth roles={['campaign_creator']}><CampaignForm /></RequireAuth>} />
        <Route path="campaigns/:id" element={<CampaignDetail />} />
        <Route path="campaigns/:id/edit" element={<RequireAuth roles={['campaign_creator']}><CampaignForm /></RequireAuth>} />
        <Route path="explorer" element={<Explorer />} />
        <Route path="verify" element={<Verify />} />
        <Route path="login" element={<Auth mode="login" />} />
        <Route path="register" element={<Auth mode="register" />} />
        <Route path="dashboard" element={<RequireAuth><Dashboard /></RequireAuth>} />
        <Route path="account/security" element={<RequireAuth><Security /></RequireAuth>} />
        <Route path="admin/campaigns" element={<RequireAuth roles={['administrator']}><AdminQueue /></RequireAuth>} />
        <Route path="admin/oversight" element={<RequireAuth roles={['administrator', 'auditor']}><Oversight /></RequireAuth>} />
        <Route path="verify-email" element={<VerifyEmail />} />
        <Route path="privacy" element={<Privacy />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
