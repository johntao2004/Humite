import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { BookIdentifier } from "../domain/types";
import { TestProviders } from "../test/TestProviders";
import { BookIdentifiersField } from "./BookIdentifiersField";

function ControlledIdentifiers({ initial }: { initial: BookIdentifier[] }) {
  const [value, setValue] = useState<BookIdentifier[]>(initial);
  return (
    <TestProviders>
      <BookIdentifiersField value={value} onChange={setValue} />
      <output data-testid="identifiers-json">{JSON.stringify(value)}</output>
    </TestProviders>
  );
}

describe("BookIdentifiersField", () => {
  it("renders 书号 group and supports adding, editing, and removing multiple 类型/编号 entries", () => {
    render(
      <ControlledIdentifiers
        initial={[{ type: "ISBN", value: "978-7-100-00001-7" }]}
      />,
    );

    const group = screen.getByRole("group", { name: "书号" });
    expect(group).toBeInTheDocument();
    expect(within(group).queryByText("类型")).not.toBeInTheDocument();
    expect(within(group).queryByText("编号")).not.toBeInTheDocument();
    const firstType = screen.getByRole("textbox", { name: "类型" });
    const firstNumber = screen.getByRole("textbox", { name: "编号" });
    expect(firstType).toHaveValue("ISBN");
    expect(firstType).toHaveAttribute("placeholder", "类型（如 ISBN）");
    expect(firstNumber).toHaveValue("978-7-100-00001-7");
    expect(firstNumber).toHaveAttribute("placeholder", "编号（如 978-7-100-00001-7）");
    const row = firstType.closest(".bk-field")?.parentElement as HTMLElement | null;
    expect(row).not.toBeNull();
    const rowClass = Array.from(row!.classList).find((name) => name.startsWith("bk-sx-"));
    expect(rowClass).toBeDefined();
    const styles = Array.from(document.head.querySelectorAll("style[data-humite-sx]"))
      .map((el) => el.textContent ?? "")
      .join("\n");
    expect(styles).toMatch(new RegExp(`@media \\(min-width: 768px\\)\\{[^}]*\\.${rowClass}\\{[^}]*align-items: center`));

    fireEvent.click(screen.getByRole("button", { name: "添加书号" }));
    const types = screen.getAllByRole("textbox", { name: "类型" });
    const numbers = screen.getAllByRole("textbox", { name: "编号" });
    expect(types).toHaveLength(2);
    expect(numbers).toHaveLength(2);

    fireEvent.change(types[1]!, { target: { value: "DOI" } });
    fireEvent.change(numbers[1]!, { target: { value: "10.1000/humite" } });
    expect(JSON.parse(screen.getByTestId("identifiers-json").textContent ?? "[]")).toEqual([
      { type: "ISBN", value: "978-7-100-00001-7" },
      { type: "DOI", value: "10.1000/humite" },
    ]);

    const removeButtons = screen.getAllByRole("button", { name: "移除书号" });
    fireEvent.click(removeButtons[0]!);
    expect(screen.getAllByRole("textbox", { name: "类型" })).toHaveLength(1);
    expect(JSON.parse(screen.getByTestId("identifiers-json").textContent ?? "[]")).toEqual([
      { type: "DOI", value: "10.1000/humite" },
    ]);
  });

  it("shows validation alert for incomplete rows and clears once completed or removed", () => {
    render(<ControlledIdentifiers initial={[]} />);

    fireEvent.click(screen.getByRole("button", { name: "添加书号" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "类型" }), { target: { value: "ISSN" } });
    expect(screen.getByRole("alert")).toHaveTextContent("请完整填写书号的类型和编号，或移除未填完整的条目。");

    fireEvent.change(screen.getByRole("textbox", { name: "编号" }), { target: { value: "1234-5678" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "类型" }), { target: { value: "" } });
    expect(screen.getByRole("alert")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "移除书号" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("disables adding, editing, and removing when disabled and localizes to English", () => {
    render(
      <TestProviders locale="en">
        <BookIdentifiersField
          disabled
          value={[{ type: "ISBN", value: "9780000000000" }]}
          onChange={vi.fn()}
        />
      </TestProviders>,
    );

    expect(screen.getByRole("group", { name: "Identifiers" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Identifier" })).toBeDisabled();
    const typeInput = screen.getByRole("textbox", { name: "Type" });
    const numberInput = screen.getByRole("textbox", { name: "Number" });
    expect(typeInput).toBeDisabled();
    expect(typeInput).toHaveAttribute("placeholder", "Type (e.g. ISBN)");
    expect(numberInput).toBeDisabled();
    expect(numberInput).toHaveAttribute("placeholder", "Number (e.g. 978-7-100-00001-7)");
    expect(screen.getByRole("button", { name: "Remove Identifier" })).toBeDisabled();
  });

  it("caps entries at 30 and disables 添加书号 once reached", () => {
    const thirty = Array.from({ length: 30 }, (_, index) => ({ type: "ID", value: String(index + 1) }));
    render(<ControlledIdentifiers initial={thirty} />);

    const addButton = screen.getByRole("button", { name: "添加书号" });
    expect(addButton).toBeDisabled();
    expect(screen.getAllByRole("textbox", { name: "类型" })).toHaveLength(30);

    fireEvent.click(screen.getAllByRole("button", { name: "移除书号" })[0]!);
    expect(screen.getAllByRole("textbox", { name: "类型" })).toHaveLength(29);
    expect(addButton).toBeEnabled();
  });
});
