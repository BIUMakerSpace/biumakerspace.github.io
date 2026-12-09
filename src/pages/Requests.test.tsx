import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

let canPrint = false;
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: "u1", email: "u@x.com", user_metadata: {} }, loading: false, isAdmin: false, canPrint }),
}));
vi.mock("@/lib/queries/catalog", () => ({ useFilamentColors: () => ({ data: [], isLoading: false }) }));
vi.mock("@/lib/queries/requests", () => ({ useCreatePrintRequest: () => ({ mutateAsync: vi.fn(), isPending: false }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const { default: Requests } = await import("./Requests");
const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><Requests /></MemoryRouter>
    </QueryClientProvider>,
  );

describe("Requests (3D printing)", () => {
  it("explains how to get access when the user has no printer role", () => {
    canPrint = false;
    renderPage();
    expect(screen.getByText(/הדפסה זמינה למשתמשים שקיבלו אישור/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /שלח בקשת הדפסה/ })).not.toBeInTheDocument();
  });

  it("shows the print form to printers", () => {
    canPrint = true;
    renderPage();
    expect(screen.getByRole("button", { name: /שלח בקשת הדפסה/ })).toBeInTheDocument();
  });
});
