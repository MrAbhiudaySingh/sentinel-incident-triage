import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Illustration, Scene } from "./art";

test("every scene is a labelled image with something in motion", () => {
  for (const scene of ["topology", "quiet", "archive", "broken"] as Scene[]) {
    const html = renderToStaticMarkup(<Illustration scene={scene} />);
    expect(html).toMatch(/<svg[^>]*role="img"[^>]*aria-label="[^"]{10,}"/);
    expect(html).toMatch(/class="(packet|bob|ping)/);
    expect(html).not.toContain("NaN");
  }
});

test("a decorative copy is hidden from screen readers", () => {
  const html = renderToStaticMarkup(<Illustration scene="topology" decorative />);
  expect(html).toContain('aria-hidden="true"');
  expect(html).not.toContain("role=");
});
