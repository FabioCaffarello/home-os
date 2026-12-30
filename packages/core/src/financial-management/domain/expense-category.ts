export const EXPENSE_CATEGORIES = [
  "housing",
  "utilities",
  "groceries",
  "transport",
  "health",
  "leisure",
  "other",
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export function isExpenseCategory(value: unknown): value is ExpenseCategory {
  return (EXPENSE_CATEGORIES as readonly unknown[]).includes(value);
}
