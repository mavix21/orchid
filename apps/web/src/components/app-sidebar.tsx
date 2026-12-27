import {
  ChartPieIcon,
  ClockIcon,
  HouseIcon,
  MoonIcon,
  SettingsIcon,
  SunIcon,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Avatar } from "@workspace/ui/components/avatar";
import { Button } from "@workspace/ui/components/button";
import {
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  sidebarMenuButtonVariants,
  SidebarMenuItem,
} from "@workspace/ui/components/sidebar";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { cn } from "@workspace/ui/lib/utils";
import * as Option from "effect/Option";

import { BrandLogo } from "@/components/brand-logo";
import { useTheme } from "@/components/theme-provider";
import { FlowerAvatar } from "@/components/flower-avatar";
import { matchesHomeView, portfolioSearch } from "@/home/home-view";
import { NewBalanceBadge } from "@/portfolio/new-balance-badge";
import { m } from "@/paraglide/messages";
import { useSavedUsername } from "@/wallet/use-saved-username";

function SidebarIdentity() {
  const { read, username } = useSavedUsername();

  if (!read)
    return (
      <>
        <Skeleton variant="avatar" className="size-10" />
        <Skeleton
          aria-label={m.settings_loading_username()}
          className="h-4 w-24"
        />
      </>
    );

  return Option.match(username, {
    onNone: () => (
      <>
        <Avatar />
        <span>{m.nav_profile()}</span>
      </>
    ),
    onSome: (name) => (
      <>
        <FlowerAvatar username={name} />
        <span data-testid="sidebar-username">@{name}</span>
      </>
    ),
  });
}

function ThemeToggle() {
  const { setTheme } = useTheme();

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={m.nav_toggle_theme()}
      onClick={() =>
        setTheme(
          document.documentElement.classList.contains("dark")
            ? "light"
            : "dark",
        )
      }
    >
      <MoonIcon className="text-icon-muted dark:hidden" />
      <SunIcon className="hidden text-icon-muted dark:block" />
    </Button>
  );
}

export function AppSidebar() {
  return (
    <aside className="sticky top-0 hidden h-svh w-(--sidebar-width) flex-col bg-sidebar text-sidebar-foreground md:flex">
      <SidebarHeader>
        <Link
          to="/home"
          aria-label={m.nav_home_link()}
          className="w-fit rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <BrandLogo />
        </Link>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <nav aria-label={m.nav_main()}>
            <SidebarMenu>
              <SidebarMenuItem>
                <Link
                  to="/home"
                  activeOptions={matchesHomeView}
                  className={sidebarMenuButtonVariants()}
                >
                  <HouseIcon />
                  <span>{m.nav_wallet()}</span>
                </Link>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <Link
                  to="/home"
                  search={portfolioSearch}
                  activeOptions={matchesHomeView}
                  className={sidebarMenuButtonVariants()}
                >
                  <ChartPieIcon />
                  <span>{m.nav_portfolio()}</span>
                  <NewBalanceBadge />
                </Link>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <Link to="/activity" className={sidebarMenuButtonVariants()}>
                  <ClockIcon />
                  <span>{m.nav_activity()}</span>
                </Link>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <Link to="/settings" className={sidebarMenuButtonVariants()}>
                  <SettingsIcon />
                  <span>{m.settings_title()}</span>
                </Link>
              </SidebarMenuItem>
            </SidebarMenu>
          </nav>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <div className="flex items-center gap-1">
          <SidebarMenu className="min-w-0 flex-1">
            <SidebarMenuItem>
              <Link
                to="/settings"
                className={cn(sidebarMenuButtonVariants({ size: "lg" }))}
              >
                <SidebarIdentity />
              </Link>
            </SidebarMenuItem>
          </SidebarMenu>
          <ThemeToggle />
        </div>
      </SidebarFooter>
    </aside>
  );
}
