import { Link, NavLink, Outlet } from "react-router";
import { OmlxKeyStoreProvider } from "@/components/omlx/OmlxKeyStoreContext";
import { cn } from "@/lib/utils";

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    "transition-colors hover:text-foreground",
    isActive ? "font-medium text-foreground" : "text-muted-foreground",
  );

export function Layout() {
  return (
    <OmlxKeyStoreProvider>
      <div className="min-h-screen">
        <header className="flex items-center justify-between border-b px-6 py-4">
          <Link to="/" className="font-medium tracking-tight">
            cyz
          </Link>
          <nav aria-label="Primary" className="flex items-center gap-4 text-sm">
            <NavLink to="/" end className={navLinkClass}>
              Setup
            </NavLink>
            <NavLink to="/admin" className={navLinkClass}>
              Admin
            </NavLink>
          </nav>
        </header>
        <main className="mx-auto max-w-4xl px-6 py-12">
          <Outlet />
        </main>
      </div>
    </OmlxKeyStoreProvider>
  );
}
