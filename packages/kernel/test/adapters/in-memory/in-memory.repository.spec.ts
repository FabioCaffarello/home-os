import { beforeEach, describe, expect, it, test } from "vitest";

import { Entity } from "../../../src/shared/domain/entity";
import { InvalidArgumentError } from "../../../src/shared/domain/errors/invalid-argument.error";
import { NotFoundError } from "../../../src/shared/domain/errors/not-found.error";
import { Uuid } from "../../../src/shared/domain/value-objects/uuid.vo";
import { InMemoryRepository } from "./in-memory.repository";
import { freshUuid } from "../../uuid";

type StubEntityConstructor = {
  entity_id?: Uuid;
  name: string;
  amount: number;
};

class StubEntity extends Entity {
  entity_id: Uuid;
  name: string;
  amount: number;

  constructor(props: StubEntityConstructor) {
    super();
    this.entity_id = props.entity_id ?? freshUuid();
    this.name = props.name;
    this.amount = props.amount;
  }

  toJSON(): unknown {
    return {
      entity_id: this.entity_id.id,
      name: this.name,
      amount: this.amount,
    };
  }
}

class StubInMemoryRepository extends InMemoryRepository<StubEntity, Uuid> {
  getEntity(): new (...args: never[]) => StubEntity {
    return StubEntity;
  }
}

describe("InMemoryRepository", () => {
  let repo: StubInMemoryRepository;

  beforeEach(() => {
    repo = new StubInMemoryRepository();
  });

  test("insere uma entidade", async () => {
    const entity = new StubEntity({ name: "Test", amount: 100 });

    await repo.insert(entity);

    expect(repo.items).toHaveLength(1);
    expect(repo.items[0]).toBe(entity);
  });

  test("insere em lote", async () => {
    const entities = [
      new StubEntity({ name: "Test", amount: 100 }),
      new StubEntity({ name: "Test", amount: 100 }),
    ];

    await repo.bulkInsert(entities);

    expect(repo.items).toHaveLength(2);
    expect(repo.items[0]).toBe(entities[0]);
    expect(repo.items[1]).toBe(entities[1]);
  });

  it("retorna todas as entidades", async () => {
    const entity = new StubEntity({ name: "name value", amount: 5 });
    await repo.insert(entity);

    expect(await repo.findAll()).toStrictEqual([entity]);
  });

  it("encontra por id", async () => {
    const entity = new StubEntity({ name: "name value", amount: 5 });
    await repo.insert(entity);

    expect(await repo.findById(entity.entity_id)).toBe(entity);
    expect(await repo.findById(freshUuid())).toBeNull();
  });

  it("lança ao atualizar entidade inexistente", async () => {
    const entity = new StubEntity({ name: "name value", amount: 5 });

    await expect(repo.update(entity)).rejects.toThrow(
      new NotFoundError(entity.entity_id, StubEntity),
    );
  });

  it("atualiza uma entidade", async () => {
    const entity = new StubEntity({ name: "name value", amount: 5 });
    await repo.insert(entity);

    const updated = new StubEntity({
      entity_id: entity.entity_id,
      name: "updated",
      amount: 1,
    });
    await repo.update(updated);

    expect(repo.items[0]?.toJSON()).toStrictEqual(updated.toJSON());
  });

  it("lança ao remover entidade inexistente", async () => {
    const uuid = new Uuid("9366b7dc-2d71-4799-b91c-c64adb205104");

    await expect(repo.delete(uuid)).rejects.toThrow(
      new NotFoundError(uuid, StubEntity),
    );
  });

  it("remove uma entidade", async () => {
    const entity = new StubEntity({ name: "name value", amount: 5 });
    await repo.insert(entity);

    await repo.delete(entity.entity_id);

    expect(repo.items).toHaveLength(0);
  });

  describe("findByIds", () => {
    it("não repete itens quando o mesmo id aparece duas vezes", async () => {
      const entity = new StubEntity({ name: "a", amount: 1 });
      await repo.insert(entity);

      const found = await repo.findByIds([entity.entity_id, entity.entity_id]);

      expect(found).toHaveLength(1);
    });
  });

  describe("existsById", () => {
    it("separa existentes de inexistentes", async () => {
      const entity = new StubEntity({ name: "a", amount: 1 });
      await repo.insert(entity);
      const missing = freshUuid();

      const result = await repo.existsById([entity.entity_id, missing]);

      expect(result.exists).toStrictEqual([entity.entity_id]);
      expect(result.not_exists).toStrictEqual([missing]);
    });

    it("devolve tudo como inexistente quando o repositório está vazio", async () => {
      const id = freshUuid();

      expect(await repo.existsById([id])).toStrictEqual({
        exists: [],
        not_exists: [id],
      });
    });

    it("lança quando a lista de ids é vazia", async () => {
      await expect(repo.existsById([])).rejects.toThrow(InvalidArgumentError);
    });
  });
});
