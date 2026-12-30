import { render, screen } from "@testing-library/react";

function MetricsCard({
  pageViews,
  avgDurationMs,
}: {
  pageViews: number;
  avgDurationMs: number;
}) {
  return (
    <section aria-label="New Relic metrics">
      <span>PageViews: {pageViews}</span>
      <span>Avg: {avgDurationMs} ms</span>
    </section>
  );
}

describe("MetricsCard", () => {
  it("renders page views and average duration", () => {
    render(<MetricsCard pageViews={120} avgDurationMs={340} />);
    expect(screen.getByText(/120/)).toBeInTheDocument();
    expect(screen.getByText(/340 ms/)).toBeInTheDocument();
  });
});
