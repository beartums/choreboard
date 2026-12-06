import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { Avatar } from "./Avatar";

const tucker = { name: "Tucker", color: "mint" };

describe("Avatar", () => {
  it("with no URL is the colour dot, exactly as before", () => {
    const { container } = render(<Avatar person={{ ...tucker, avatar_url: null }} />);
    expect(container.innerHTML).toBe('<span class="swatch c-mint" aria-hidden="true"></span>');
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("with no URL and empty=none shows nothing", () => {
    const { container } = render(<Avatar person={tucker} empty="none" />);
    expect(container.innerHTML).toBe("");
  });

  it("shows the picture, lazily, named, ringed in the person's colour", () => {
    render(<Avatar person={{ ...tucker, avatar_url: "https://pics.example/u/t/avatar" }} size={24} />);
    const img = screen.getByRole("img", { name: "Tucker" });
    expect(img).toHaveAttribute("src", "https://pics.example/u/t/avatar");
    expect(img).toHaveAttribute("loading", "lazy");
    const box = img.parentElement!;
    expect(box).toHaveClass("avatar", "c-mint");
    expect(box.style.width).toBe("24px");
  });

  it("falls back to the dot in the same box when the picture fails", () => {
    const { container } = render(<Avatar person={{ ...tucker, avatar_url: "https://pics.example/broken" }} size={24} />);
    fireEvent.error(screen.getByRole("img"));
    expect(screen.queryByRole("img")).toBeNull();
    const box = container.querySelector("[data-avatar]") as HTMLElement;
    expect(box.style.width).toBe("24px");
    expect(box.style.height).toBe("24px");
    expect(box.querySelector(".swatch.c-mint")).not.toBeNull();
    expect(box).not.toHaveClass("c-mint");             // no colour disc behind the dot
  });

  it("tries again when the URL changes", () => {
    const { rerender } = render(<Avatar person={{ ...tucker, avatar_url: "https://pics.example/a" }} />);
    fireEvent.error(screen.getByRole("img"));
    rerender(<Avatar person={{ ...tucker, avatar_url: "https://pics.example/b" }} />);
    expect(screen.getByRole("img")).toHaveAttribute("src", "https://pics.example/b");
  });

  it("hovering a picture a moment shows a big copy with the name; leaving hides it", () => {
    vi.useFakeTimers();
    try {
      render(<Avatar person={{ ...tucker, avatar_url: "/u/t/avatar" }} size={20} />);
      const box = document.querySelector("[data-avatar]")!;
      fireEvent.mouseEnter(box);
      expect(screen.queryByRole("tooltip")).toBeNull();
      act(() => { vi.advanceTimersByTime(300); });
      const peek = screen.getByRole("tooltip");
      expect(peek.querySelector("img")?.getAttribute("src")).toBe("/u/t/avatar");
      expect(peek.querySelector("img")?.getAttribute("width")).toBe("168");
      expect(peek.textContent).toBe("Tucker");
      fireEvent.mouseLeave(box);
      expect(screen.queryByRole("tooltip")).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("no peek for the dot", () => {
    vi.useFakeTimers();
    try {
      const { container } = render(<Avatar person={{ ...tucker, avatar_url: null }} />);
      fireEvent.mouseEnter(container.firstChild as Element);
      act(() => { vi.advanceTimersByTime(300); });
      expect(screen.queryByRole("tooltip")).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});
