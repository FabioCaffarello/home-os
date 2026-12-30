import { Uuid } from "@home-os/kernel";

export class ExpenseId extends Uuid {
  declare protected readonly brand: "ExpenseId";
}
