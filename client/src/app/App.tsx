import { Suspense, lazy } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { DashboardLayout } from '@/layouts/DashboardLayout';
import { PublicLayout } from '@/layouts/PublicLayout';
import { GuestOnly, RequireAuth } from './guards';
import Home from '@/pages/public/Home';
import CollegesPublic from '@/pages/public/Colleges';
import { Login, Register, ForgotPassword, ResetPassword } from '@/pages/public/AuthPages';
import ApplyCollege from '@/pages/public/ApplyCollege';
import NotFound from '@/pages/public/NotFound';
import Explore from '@/pages/public/Explore';
import EventDetail from '@/pages/public/EventDetail';
import ManageEvents from '@/pages/dashboard/ManageEvents';
import EventForm from '@/pages/dashboard/EventForm';
import EventManage from '@/pages/dashboard/EventManage';
import MyRegistrations from '@/pages/dashboard/MyRegistrations';
import MyTeams from '@/pages/dashboard/MyTeams';
import Overview from '@/pages/dashboard/Overview';
import CollegesAdmin from '@/pages/dashboard/CollegesAdmin';
import Departments from '@/pages/dashboard/Departments';
import UsersPage from '@/pages/dashboard/Users';
import AuditLogs from '@/pages/dashboard/AuditLogs';
import CollegeProfile from '@/pages/dashboard/CollegeProfile';
import Profile from '@/pages/dashboard/Profile';
import NotificationsPage from '@/features/notifications/NotificationsPage';
import NotificationPreferencesPage from '@/features/notifications/NotificationPreferencesPage';
import { AttendanceLayout } from '@/pages/attendance/AttendanceLayout';
import AttendanceDashboard from '@/pages/attendance/AttendanceDashboard';
// The chat UI (emoji picker, composer, panels) is loaded only when someone opens Messages.
const ChatPage = lazy(() => import('@/features/chat/ChatPage'));
const chatFallback = <div className="h-[60vh] animate-pulse rounded-lg bg-secondary" aria-busy="true" aria-label="Loading messages" />;
// The scanner pulls in the QR-decoding library, so it is loaded only when an organizer opens it.
const ScannerPage = lazy(() => import('@/pages/attendance/ScannerPage'));
import AttendeeManagement from '@/pages/attendance/AttendeeManagement';
import AttendanceDetails from '@/pages/attendance/AttendanceDetails';
import SessionManagement from '@/pages/attendance/SessionManagement';
import AttendanceHistory from '@/pages/attendance/AttendanceHistory';
import AttendanceReports from '@/pages/attendance/AttendanceReports';
import MyQrPass from '@/pages/attendance/MyQrPass';
import StudentAttendancePortal from '@/pages/attendance/StudentAttendancePortal';
// Slice 6: the AI career pages (markdown renderer, charts) load only when someone opens them.
const CareerHub = lazy(() => import('@/pages/ai/CareerHub'));
const AssistantPage = lazy(() => import('@/pages/ai/AssistantPage'));
const ResumesPage = lazy(() => import('@/pages/ai/ResumesPage'));
const AnalysisPage = lazy(() => import('@/pages/ai/AnalysisPage'));
const JobMatchPage = lazy(() => import('@/pages/ai/JobMatchPage'));
const JobMatchResultPage = lazy(() => import('@/pages/ai/JobMatchPage').then((m) => ({ default: m.JobMatchResultPage })));
const SkillsPage = lazy(() => import('@/pages/ai/SkillsPage'));
const InterviewsPage = lazy(() => import('@/pages/ai/InterviewsPage'));
const InterviewSessionPage = lazy(() => import('@/pages/ai/InterviewSessionPage'));
const InterviewResultsPage = lazy(() => import('@/pages/ai/InterviewResultsPage'));
const RoadmapPage = lazy(() => import('@/pages/ai/RoadmapPage'));
const UsagePage = lazy(() => import('@/pages/ai/UsagePage'));
const aiFallback = <div className="h-[50vh] animate-pulse rounded-lg bg-secondary" aria-busy="true" aria-label="Loading" />;
// Slice 7: certificates & gamification
const MyCertificates = lazy(() => import('@/pages/certificates/MyCertificates'));
const VerifyCertificate = lazy(() => import('@/pages/certificates/VerifyCertificate'));
const ManageCertificates = lazy(() => import('@/pages/certificates/ManageCertificates'));
const EventCertificates = lazy(() => import('@/pages/certificates/EventCertificates'));
const MyAchievements = lazy(() => import('@/pages/gamification/MyAchievements'));
const LeaderboardPage = lazy(() => import('@/pages/gamification/LeaderboardPage'));
const AnalyticsDashboard = lazy(() => import('@/pages/analytics/AnalyticsDashboard'));
const EventAnalytics = lazy(() => import('@/pages/analytics/EventAnalytics'));
const MyAnalytics = lazy(() => import('@/pages/analytics/MyAnalytics'));
const ReportsPage = lazy(() => import('@/pages/reports/ReportsPage'));
const TenantUsagePage = lazy(() => import('@/pages/tenant/TenantUsagePage'));
const PlatformDashboard = lazy(() => import('@/pages/platform/PlatformDashboard'));
const TenantsPage = lazy(() => import('@/pages/platform/TenantsPage'));
const TenantDetail = lazy(() => import('@/pages/platform/TenantDetail'));
const OperationsPage = lazy(() => import('@/pages/platform/OperationsPage'));
const GamificationAdmin = lazy(() => import('@/pages/gamification/GamificationAdmin'));
const ai = (el: JSX.Element) => <Suspense fallback={aiFallback}>{el}</Suspense>;

export default function App() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route path="/" element={<Home />} />
        <Route path="/events" element={<Explore />} />
        <Route path="/events/:slug" element={<EventDetail />} />
        <Route path="/colleges" element={<CollegesPublic />} />
        <Route path="/verify" element={ai(<VerifyCertificate />)} />
        <Route path="/verify/:code" element={ai(<VerifyCertificate />)} />
      </Route>

      <Route element={<GuestOnly />}>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/apply" element={<ApplyCollege />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
      </Route>
      <Route path="/reset-password" element={<ResetPassword />} />

      <Route path="/app" element={<RequireAuth />}>
        <Route element={<DashboardLayout />}>
          <Route index element={<Overview />} />
          <Route path="profile" element={<Profile />} />
          <Route path="messages" element={<Suspense fallback={chatFallback}><ChatPage /></Suspense>} />
          <Route path="messages/:conversationId" element={<Suspense fallback={chatFallback}><ChatPage /></Suspense>} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="notifications/preferences" element={<NotificationPreferencesPage />} />
          <Route element={<RequireAuth roles={['college_admin', 'organizer']} />}>
            <Route path="events" element={<ManageEvents />} />
            <Route path="events/new" element={<EventForm />} />
            <Route path="events/:id" element={<EventManage />} />
            <Route path="events/:id/edit" element={<EventForm />} />
            <Route path="events/:id/certificates" element={ai(<EventCertificates />)} />
            <Route path="events/:id/attendance" element={<AttendanceLayout />}>
              <Route index element={<AttendanceDashboard />} />
              <Route path="scan" element={<ScannerPage />} />
              <Route path="attendees" element={<AttendeeManagement />} />
              <Route path="attendees/:registrationId" element={<AttendanceDetails />} />
              <Route path="sessions" element={<SessionManagement />} />
              <Route path="history" element={<AttendanceHistory />} />
              <Route path="reports" element={<AttendanceReports />} />
            </Route>
          </Route>
          <Route element={<RequireAuth roles={['student']} />}>
            <Route path="registrations" element={<MyRegistrations />} />
            <Route path="teams" element={<MyTeams />} />
            <Route path="attendance" element={<StudentAttendancePortal />} />
            <Route path="certificates" element={ai(<MyCertificates />)} />
            <Route path="achievements" element={ai(<MyAchievements />)} />
            <Route path="attendance/:eventId/pass" element={<MyQrPass />} />
            <Route path="ai" element={ai(<CareerHub />)} />
            <Route path="ai/assistant/:conversationId?" element={ai(<AssistantPage />)} />
            <Route path="ai/resumes" element={ai(<ResumesPage />)} />
            <Route path="ai/resumes/analyses/:id" element={ai(<AnalysisPage />)} />
            <Route path="ai/jobs" element={ai(<JobMatchPage />)} />
            <Route path="ai/jobs/matches/:id" element={ai(<JobMatchResultPage />)} />
            <Route path="ai/skills" element={ai(<SkillsPage />)} />
            <Route path="ai/interviews" element={ai(<InterviewsPage />)} />
            <Route path="ai/interviews/:id" element={ai(<InterviewSessionPage />)} />
            <Route path="ai/interviews/:id/results" element={ai(<InterviewResultsPage />)} />
            <Route path="ai/roadmap" element={ai(<RoadmapPage />)} />
            <Route path="my-analytics" element={ai(<MyAnalytics />)} />
          </Route>
          <Route element={<RequireAuth roles={['student', 'college_admin']} />}>
            <Route path="ai/usage" element={ai(<UsagePage />)} />
          </Route>
          <Route element={<RequireAuth roles={['super_admin']} />}>
            <Route path="colleges" element={<CollegesAdmin />} />
            <Route path="platform" element={ai(<PlatformDashboard />)} />
            <Route path="platform/tenants" element={ai(<TenantsPage />)} />
            <Route path="platform/tenants/:id" element={ai(<TenantDetail />)} />
            <Route path="platform/operations" element={ai(<OperationsPage />)} />
          </Route>
          <Route element={<RequireAuth roles={['student', 'organizer', 'college_admin', 'super_admin']} />}>
            <Route path="leaderboard" element={ai(<LeaderboardPage />)} />
          </Route>
          <Route element={<RequireAuth roles={['organizer', 'college_admin', 'super_admin']} />}>
            <Route path="certificates/manage" element={ai(<ManageCertificates />)} />
          </Route>
          <Route element={<RequireAuth roles={['college_admin']} />}>
            <Route path="departments" element={<Departments />} />
            <Route path="college" element={<CollegeProfile />} />
            <Route path="gamification" element={ai(<GamificationAdmin />)} />
            <Route path="usage" element={ai(<TenantUsagePage />)} />
          </Route>
          <Route element={<RequireAuth roles={['super_admin', 'college_admin']} />}>
            <Route path="users" element={<UsersPage />} />
            <Route path="audit" element={<AuditLogs />} />
            <Route path="analytics" element={ai(<AnalyticsDashboard />)} />
            <Route path="analytics/events/:id" element={ai(<EventAnalytics />)} />
            <Route path="reports" element={ai(<ReportsPage />)} />
          </Route>
          <Route path="*" element={<Navigate to="/app" replace />} />
        </Route>
      </Route>

      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
