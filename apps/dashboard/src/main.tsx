import { FullScreenProvider } from "@/ui/full-screen";
import { LoginBackdrop } from "@/features/auth/components/login-backdrop";
import { watchSlowAssets } from "@/lib/slow-requests";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@/app/app";
import { QueryClientProvider } from "@tanstack/react-query";
import { MotionFeatures } from "@/lib/motion";
import { queryClient } from "@/lib/query-client";
import { lockZoomWhenInstalled } from "@/lib/app-zoom-lock";
import { retainKeyboardViewport } from "@/lib/keyboard-viewport";
import { installChunkRecovery, watchForNewRelease } from "@/lib/chunk-recovery";
import { reportRouteFailure } from "@/lib/route-diagnostics";
import { installNavigation } from "@/lib/navigation/history";
import { captureInstallPrompt } from "@/features/device-setup/store";
import { registerNotificationsWorker } from "@/features/notifications/push";
import "@/styles/globals.css";

// First: it names history entries and hears popstate before the app does.
installNavigation();
installChunkRecovery();
watchForNewRelease();
watchSlowAssets();
lockZoomWhenInstalled();
// Every sheet and dialog rides on the software keyboard (lib/keyboard-viewport).
retainKeyboardViewport();
captureInstallPrompt();
void registerNotificationsWorker();
window.addEventListener("vite:preloadError", (event) => {
  if ("payload" in event) reportRouteFailure(event.payload);
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionFeatures>
        <FullScreenProvider backdrop={<LoginBackdrop />}>
          <App />
        </FullScreenProvider>
      </MotionFeatures>
    </QueryClientProvider>
  </StrictMode>,
);
