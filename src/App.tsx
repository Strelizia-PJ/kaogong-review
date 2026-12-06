import { Navigate, Route, Routes } from 'react-router-dom'
import { useSyncExternalStore } from 'react'
import { getCurrentUserId, subscribeCurrentUser } from './db/current-user'
import ErrorBoundary from './components/ErrorBoundary'
import AppShell from './components/AppShell'
import LibraryPage from './pages/LibraryPage'
import MistakesPage from './pages/MistakesPage'
import ReviewPage from './pages/ReviewPage'
import SettingsPage from './pages/SettingsPage'
import StatsPage from './pages/StatsPage'
import TodayPage from './pages/TodayPage'
import SubjectDetailPage from './pages/library/SubjectDetailPage'
import KnowledgePointDetailPage from './pages/library/KnowledgePointDetailPage'
import KnowledgePointNewPage from './pages/library/KnowledgePointNewPage'
import KnowledgePointEditPage from './pages/library/KnowledgePointEditPage'
import MistakeNewPage from './pages/mistakes/MistakeNewPage'
import MistakeDetailPage from './pages/mistakes/MistakeDetailPage'
import MistakeEditPage from './pages/mistakes/MistakeEditPage'

export default function App() {
  const uid = useSyncExternalStore(subscribeCurrentUser, getCurrentUserId)
  return (
    <ErrorBoundary key={uid}>
      <Routes>
        <Route element={<AppShell />}>
          <Route path="/" element={<TodayPage />} />
          <Route path="/review" element={<ReviewPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/library/subject/:subjectId" element={<SubjectDetailPage />} />
          <Route path="/library/kp/new" element={<KnowledgePointNewPage />} />
          <Route path="/library/kp/:kpId" element={<KnowledgePointDetailPage />} />
          <Route path="/library/kp/:kpId/edit" element={<KnowledgePointEditPage />} />
          <Route path="/stats" element={<StatsPage />} />
          <Route path="/mistakes" element={<MistakesPage />} />
          <Route path="/mistakes/new" element={<MistakeNewPage />} />
          <Route path="/mistakes/:mistakeId" element={<MistakeDetailPage />} />
          <Route path="/mistakes/:mistakeId/edit" element={<MistakeEditPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </ErrorBoundary>
  )
}
