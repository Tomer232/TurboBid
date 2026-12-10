import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderInApp } from "../../../test/render";
import { DocumentUploads } from "./DocumentUploads";
import { Nudges } from "./Nudges";

const NOTICE = {
  en: "Files are read by an AI model (Claude on AWS Bedrock). Private details are never shown to buyers.",
  he: "הקבצים נקראים על ידי מודל בינה מלאכותית (Claude ב-AWS Bedrock). פרטים אישיים לעולם לא מוצגים לקונים.",
} as const;

function renderDocuments(locale: "en" | "he", listingStatus: "draft" | "closed" = "draft") {
  return renderInApp(
    <DocumentUploads
      documents={{ rows: [], add: vi.fn(), remove: vi.fn() }}
      listingStatus={listingStatus}
      reload={vi.fn()}
      onRecheck={vi.fn()}
    />,
    { locale },
  );
}

describe("CN-1 document consent notice (spec 043 AC-18)", () => {
  it.each(["en", "he"] as const)("shows the notice beside the document upload in %s, with no checkbox", (locale) => {
    renderDocuments(locale);
    expect(screen.getByText(NOTICE[locale])).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("hides the notice when the listing is closed and takes no uploads", () => {
    renderDocuments("en", "closed");
    expect(screen.queryByText(NOTICE.en)).not.toBeInTheDocument();
  });

  it("shows the notice beside the nudge uploads", () => {
    renderInApp(<Nudges badges={[]} mileageNudges={["garage_invoice"]} onFiles={vi.fn()} />);
    expect(screen.getByText(NOTICE.en)).toBeInTheDocument();
  });
});
