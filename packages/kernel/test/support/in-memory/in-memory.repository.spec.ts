import { beforeEach, describe, expect, it, test } from "vitest";

import { Entity } from "../../../src/domain/entity";
import { NotFoundError } from "../../../src/domain/errors/not-found.error";
import { Uuid } from "../../../src/domain/value-objects/uuid.vo";
import { sequentialUuidGenerator } from "../sequential-uuid";
import { InMemoryRepository } from "./in-memory.repository";

let nextUuid = sequentialUuidGenerator();

type StubEntityConstructor = {
  entity_id?: Uuid;
  name: string;
  amount: number;
};

class StubEntity extends Entity<Uuid> {
  name: string;
  amount: number;

  constructor(props: StubEntityConstructor) {
    super(props.entity_id ?? new Uuid(nextUuid()));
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
  protected clone(entity: StubEntity): StubEntity {
    return new StubEntity({
      entity_id: new Uuid(entity.entity_id.toString()),
      name: entity.name,
      amount: entity.amount,
    });
  }

  getEntity(): new (...args: never[]) => StubEntity {
    return StubEntity;
  }
}

describe("InMemoryRepository", () => {
  let repo: StubInMemoryRepository;

  beforeEach(() => {
    nextUuid = sequentialUuidGenerator();
    repo = new StubInMemoryRepository();
  });

  test("insere uma entidade", async () => {
    const entity = new StubEntity({ name: "Test", amount: 100 });

    await repo.insert(entity);

    const stored = await repo.findAll();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toStrictEqual(entity);
    expect(stored[0]).not.toBe(entity);
  });

  test("insere em lote", async () => {
    const entities = [
      new StubEntity({ name: "Test", amount: 100 }),
      new StubEntity({ name: "Test", amount: 100 }),
    ];

    await repo.bulkInsert(entities);

    const stored = await repo.findAll();
    expect(stored).toHaveLength(2);
    expect(stored[0]).toStrictEqual(entities[0]);
    expect(stored[1]).toStrictEqual(entities[1]);
    expect(stored[0]).not.toBe(entities[0]);
  });

  it("retorna todas as entidades", async () => {
    const entity = new StubEntity({ name: "name value", amount: 5 });
    await repo.insert(entity);

    expect(await repo.findAll()).toStrictEqual([entity]);
  });

  it("não expõe a coleção interna em findAll", async () => {
    const entity = new StubEntity({ name: "name value", amount: 5 });
    await repo.insert(entity);

    const result = await repo.findAll();
    result.pop();

    expect(await repo.findAll()).toStrictEqual([entity]);
  });

  it("encontra por id", async () => {
    const entity = new StubEntity({ name: "name value", amount: 5 });
    await repo.insert(entity);

    const found = await repo.findById(entity.entity_id);
    expect(found).toStrictEqual(entity);
    expect(found).not.toBe(entity);
    expect(await repo.findById(new Uuid(nextUuid()))).toBeNull();
  });

  it("isola o estado guardado das referências de entrada e de saída", async () => {
    const entity = new StubEntity({ name: "stored", amount: 1 });
    await repo.insert(entity);
    entity.name = "changed after insert";

    const returned = await repo.findById(entity.entity_id);
    expect(returned?.name).toBe("stored");
    if (!returned) throw new Error("Inserted entity was not found");
    returned.name = "changed after read";

    expect((await repo.findById(entity.entity_id))?.name).toBe("stored");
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

    expect((await repo.findAll())[0]?.toJSON()).toStrictEqual(updated.toJSON());
  });

  it("não altera o estado guardado quando o objeto de update muda depois", async () => {
    const entity = new StubEntity({ name: "before", amount: 1 });
    await repo.insert(entity);
    const updated = new StubEntity({
      entity_id: entity.entity_id,
      name: "updated",
      amount: 2,
    });
    await repo.update(updated);
    updated.name = "changed after update";

    expect((await repo.findById(entity.entity_id))?.name).toBe("updated");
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

    expect(await repo.findAll()).toHaveLength(0);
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
      const missing = new Uuid(nextUuid());

      const result = await repo.existsById([entity.entity_id, missing]);

      expect(result.exists).toStrictEqual([entity.entity_id]);
      expect(result.not_exists).toStrictEqual([missing]);
    });

    it("devolve tudo como inexistente quando o repositório está vazio", async () => {
      const id = new Uuid(nextUuid());

      expect(await repo.existsById([id])).toStrictEqual({
        exists: [],
        not_exists: [id],
      });
    });

    it("aceita lista vazia sem inventar ids ausentes", async () => {
      await expect(repo.existsById([])).resolves.toStrictEqual({
        exists: [],
        not_exists: [],
      });
    });
  });
});
