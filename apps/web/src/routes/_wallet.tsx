import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";
import { SidebarProvider } from "@workspace/ui/components/sidebar";

import { AppSidebar } from "@/components/app-sidebar";
import { ShellScreens } from "@/components/screen";
import { SessionGate } from "@/wallet/session-gate";
import { deviceHoldsWallet } from "@/wallet/wallet-cookie";

export const Route = createFileRoute("/_wallet")({
  headers: () => ({ "Cache-Control": "private, no-store" }),
  beforeLoad: () => {
    if (!deviceHoldsWallet()) throw redirect({ to: "/" });
  },
  component: WalletLayout,
});

function WalletLayout() {
  return (
    <SessionGate>
      <SidebarProvider>
        <AppSidebar />
        <div className="flex min-w-0 flex-1 flex-col md:bg-sidebar md:py-2 md:pr-2">
          <div className="flex flex-1 flex-col canvas-panel md:rounded-xl md:shadow-surface md:ring-1 md:ring-foreground/5">
            <ShellScreens>
              <Outlet />
            </ShellScreens>
          </div>
        </div>
      </SidebarProvider>
    </SessionGate>
  );
}
