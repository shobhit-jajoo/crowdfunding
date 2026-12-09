import { Outlet } from 'react-router-dom';
import Header from './Header.jsx';
import Footer from './Footer.jsx';
import EmailBanner from './EmailBanner.jsx';

export default function Layout() {
  return (
    <div className="flex min-h-screen flex-col">
      <Header />
      <EmailBanner />
      <main className="flex-1">
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}
