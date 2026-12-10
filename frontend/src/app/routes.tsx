import { LobbyPage } from "../pages/LobbyPage";
import type { RouteObject } from "react-router";
import { AppShell } from "../components/AppShell";
import { DebateRoomPage } from "../pages/DebateRoomPage";
import { DebateRoomPreviewPage } from "../pages/DebateRoomPreviewPage";
import { DashboardPage } from "../pages/DashboardPage";
import { HomePage } from "../pages/HomePage";
import { NotFoundPage } from "../pages/NotFoundPage";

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
    ],
  },
];
