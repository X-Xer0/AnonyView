import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ApiError } from "../errors";
import { Failure } from "./Feedback";
import { MediaImage } from "./MediaImage";
import { Position } from "./Position";
import { ProfileView } from "./ProfileView";
import { centerIndex } from "./ReelView";

const noop = () => {};

it("renders the active manual tab and a login-only explanation without a skeleton", () => {
  const markup = renderToStaticMarkup(<ProfileView username="alice" tab="tagged" viewer={null} onTabChange={noop}
    onClose={noop} onOpen={noop} onVisit={noop} refresh={0} />);
  expect(markup).toContain('aria-controls="panel-tagged"');
  expect(markup.match(/aria-selected="true"/g)).toHaveLength(1);
  expect(markup).toContain("Tagged posts require a login");
  expect(markup).not.toContain("Loading profile");
});

it("only offers retries for temporary failures and never echoes arbitrary details", () => {
  for (const code of ["network", "timeout", "temporary", "rate_limited"]) {
    const markup = renderToStaticMarkup(<Failure error={new ApiError(code, 1900000000000)} retry={noop} />);
    expect(markup).toContain("Try again after");
    expect(markup).toContain('class="btn-secondary btn-retry"');
  }
  for (const code of ["denied", "login_required", "bad_response", "PRIVATE-MARKER"]) {
    const markup = renderToStaticMarkup(<Failure error={new ApiError(code)} retry={noop} />);
    expect(markup).not.toContain("PRIVATE-MARKER");
    expect(markup).not.toContain("Try again");
  }
});

it.each([1, 12, 50, 100])("renders fixed-size navigation for %i frames", (total) => {
  const markup = renderToStaticMarkup(<Position noun="item" index={total - 1} total={total} move={noop} />);
  expect(markup.match(/<button/g)).toHaveLength(2);
  expect(markup).toContain(`${total} of ${total}`);
  expect(markup).toContain('aria-label="Next item" aria-disabled="true"');
});

it("shows an explicit placeholder and never emits an empty image source", () => {
  const markup = renderToStaticMarkup(<MediaImage src="" alt="Profile picture" />);
  expect(markup).toContain("Profile picture unavailable");
  expect(markup).not.toContain("<img");
});

it("selects the center reel across snap boundaries and overscroll", () => {
  expect(centerIndex(-25, 100, 1000)).toBe(0);
  expect(centerIndex(149, 100, 1000)).toBe(1);
  expect(centerIndex(151, 100, 1000)).toBe(2);
  expect(centerIndex(100000, 100, 1000)).toBe(999);
  expect(centerIndex(100, 0, 1000)).toBe(-1);
});
