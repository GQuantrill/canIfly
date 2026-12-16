import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AuthProvider } from './context/AuthProvider';
import { useAuth } from './context/AuthContext';
import { AddCharacterNotice, Header } from './components/Header';
import { Landing } from './pages/Landing';
import { Doctrines } from './pages/Doctrines';
import { DoctrinePage } from './pages/DoctrinePage';
import { FitPage } from './pages/FitPage';
import { Admin } from './pages/Admin';

function Shell() {
  const { t } = useTranslation();
  const { user, loading } = useAuth();
  if (loading) return <main className="page muted">{t('app.loading')}</main>;
  if (!user) return <Landing />;
  return (
    <>
      <Header />
      <AddCharacterNotice />
      <Routes>
        <Route path="/" element={<Doctrines />} />
        <Route path="/doctrines" element={<Navigate to="/" replace />} />
        <Route path="/doctrines/:id" element={<DoctrinePage />} />
        <Route path="/fits/:fitId" element={<FitPage />} />
        <Route path="/admin" element={user.siteAdmin ? <Admin /> : <Navigate to="/" replace />} />
        <Route path="*" element={<main className="page muted">{t('app.notFound')}</main>} />
      </Routes>
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Shell />
      </AuthProvider>
    </BrowserRouter>
  );
}
