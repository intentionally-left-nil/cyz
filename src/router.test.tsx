import { expect, test } from "@rstest/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App";
import { createRouter, createTestRouter } from "./router";

const renderAt = (path: string) => render(<App router={createTestRouter([path])} />);

test("home renders the oMLX setup screen", () => {
  renderAt("/");
  expect(screen.getByRole("heading", { name: "Set up oMLX" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
});

test("unknown paths render the not-found page, which links home", async () => {
  renderAt("/nope/nothing");
  expect(screen.getByRole("heading", { name: "Page not found" })).toBeInTheDocument();

  await userEvent.click(screen.getByRole("link", { name: "Back to home" }));
  expect(screen.getByRole("heading", { name: "Set up oMLX" })).toBeInTheDocument();
});

test("the layout brand links home", async () => {
  renderAt("/missing");
  await userEvent.click(screen.getByRole("link", { name: "cyz" }));
  expect(screen.getByRole("heading", { name: "Set up oMLX" })).toBeInTheDocument();
});

test("createRouter builds a browser router over the same routes", () => {
  const router = createRouter();
  expect(router.state.location.pathname).toBe("/");
  router.dispose();
});
