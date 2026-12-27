import { createBrowserRouter, createMemoryRouter, type RouteObject } from "react-router";
import { Admin } from "@/routes/Admin";
import { Layout } from "@/routes/Layout";
import { NotFound } from "@/routes/NotFound";
import { Setup } from "@/routes/Setup";

export const routes: RouteObject[] = [
  {
    path: "/",
    Component: Layout,
    children: [
      { index: true, Component: Setup },
      { path: "admin", Component: Admin },
      { path: "*", Component: NotFound },
    ],
  },
];

export const createRouter = () => createBrowserRouter(routes);

/** For tests: the same route table with no browser history. */
export const createTestRouter = (initialEntries: string[] = ["/"]) =>
  createMemoryRouter(routes, { initialEntries });
