import { EvaluationPage } from "../features/debate-room/EvaluationResult";
import { LobbyPage } from "../pages/LobbyPage";
import type { ReactNode } from "react";
import type { RouteObject } from "react-router";
import { AppShell } from "../components/AppShell";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { DebateRoomPage } from "../pages/DebateRoomPage";
import { DebateRoomPreviewPage } from "../pages/DebateRoomPreviewPage";
import { DashboardPage } from "../pages/DashboardPage";
import { HistoryPage } from "../pages/HistoryPage";
import { HomePage } from "../pages/HomePage";
import { LobbyPreviewPage } from "../pages/LobbyPreviewPage";
import { LoginPage } from "../pages/LoginPage";
import { NotFoundPage } from "../pages/NotFoundPage";
import { ResultsPage } from "../pages/ResultsPage";

const guard = (node: ReactNode) => <ErrorBoundary>{node}</ErrorBoundary>;

export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    children: [
      { index: true, element: <HomePage /> },
      { path: "lobby", element: <LobbyPage /> },
      { path: "dashboard", element: <DashboardPage /> },
      { path: "room/preview", element: <DebateRoomPreviewPage /> },
      { path: "room/:roomId", element: <DebateRoomPage /> },
      { path: "*", element: <NotFoundPage /> },
      { index: true, element: guard(<HomePage />) },
      { path: "login", element: guard(<LoginPage />) },
      { path: "account", element: guard(<LoginPage />) },
      { path: "lobby", element: guard(<LobbyPage />) },
      { path: "lobby/preview", element: guard(<LobbyPreviewPage />) },
      { path: "dashboard", element: guard(<DashboardPage />) },
      { path: "history", element: guard(<HistoryPage />) },
      { path: "room/:sessionId", element: guard(<DebateRoomPage />) },
      { path: "sessions/:sessionId/result", element: guard(<EvaluationPage />) },
      { path: "results/:sessionId", element: guard(<ResultsPage />) },
      { path: "*", element: guard(<NotFoundPage />) },
    ],
  },
];
