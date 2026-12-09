import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Workshop } from "@/lib/workshops";

const base = { description: "", image_url: null, notice: null, sort_order: 0, created_at: "", updated_at: "" };
let workshops: Workshop[] = [];
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: null, loading: false, isAdmin: false }) }));
vi.mock("@/lib/queries/workshops", () => ({ useWorkshops: () => ({ data: workshops }) }));

const { default: WorkshopsStrip } = await import("./WorkshopsStrip");
const renderStrip = () => render(<MemoryRouter><WorkshopsStrip /></MemoryRouter>);

describe("WorkshopsStrip", () => {
  it("links each published workshop to its section, with its start date or 'coming soon'", () => {
    workshops = [
      { ...base, id: "w1", title: "רובוט הולך", is_published: true, meetings: [{
        id: "m1", workshop_id: "w1", title: "מפגש 1", starts_at: "2026-11-16T16:00:00Z", capacity: 12,
        is_cancelled: false, created_at: "", updated_at: "", registered_count: 0, is_registered: false,
      } as Workshop["meetings"][number]] },
      { ...base, id: "w2", title: "הסדנה הבאה", is_published: true, meetings: [] },
      { ...base, id: "w3", title: "טיוטה", is_published: false, meetings: [] },
    ];
    renderStrip();
    expect(screen.getByRole("link", { name: /רובוט הולך/ })).toHaveAttribute("href", "/workshops#w1");
    expect(screen.getByText("מתחילים ב־16.11.2026")).toBeInTheDocument();
    expect(screen.getByText("מועד: טרם נקבע (TBD)")).toBeInTheDocument();
    expect(screen.queryByText("טיוטה")).not.toBeInTheDocument();
  });

  it("renders nothing when no workshop is published", () => {
    workshops = [];
    const { container } = renderStrip();
    expect(container).toBeEmptyDOMElement();
  });
});
