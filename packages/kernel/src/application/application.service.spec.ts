import { beforeEach, describe, expect, it, vi } from "vitest";
import { UnitOfWorkFakeInMemory } from "../../test/support/in-memory/fake-unit-of-work-in-memory";
import { sequentialUuidGenerator } from "../../test/support/sequential-uuid";
import { AggregateRoot } from "../domain/aggregate-root";
import { DomainEventMediator } from "../domain/events/domain-event-mediator";
import type { IUnitOfWork } from "../domain/repository/unit-of-work.interface";
import { Uuid } from "../domain/value-objects/uuid.vo";
import { ApplicationService } from "./application.service";

let nextUuid = sequentialUuidGenerator();
const testInstant = () => new Date("2026-12-24T12:00:00.000Z");

class StubAggregateRoot extends AggregateRoot<Uuid> {
  toJSON(): unknown {
    throw new Error("Method not implemented.");
  }

  constructor() {
    super(new Uuid(nextUuid()));
  }
}

describe("ApplicationService", () => {
  let uow: IUnitOfWork;
  let domainEventMediator: DomainEventMediator;
  let applicationService: ApplicationService;

  beforeEach(() => {
    nextUuid = sequentialUuidGenerator();
    uow = new UnitOfWorkFakeInMemory();
    domainEventMediator = new DomainEventMediator({
      on: () => undefined,
      emitAsync: async () => [],
    });
    applicationService = new ApplicationService(uow, domainEventMediator);
  });

  describe("start", () => {
    it("inicia a unidade de trabalho", async () => {
      const startSpy = vi.spyOn(uow, "start");
      await applicationService.start();
      expect(startSpy).toHaveBeenCalled();
    });
  });

  describe("finish", () => {
    it("publica eventos de domínio, commita, e só então publica os de integração", async () => {
      const aggregateRoot = new StubAggregateRoot();
      uow.addAggregateRoot(aggregateRoot);

      const order: string[] = [];
      const publishSpy = vi
        .spyOn(domainEventMediator, "publish")
        .mockImplementation(async () => {
          order.push("publish");
        });
      const commitSpy = vi.spyOn(uow, "commit").mockImplementation(async () => {
        order.push("commit");
      });
      const publishIntegrationSpy = vi
        .spyOn(domainEventMediator, "publishIntegrationEvents")
        .mockImplementation(async () => {
          order.push("publishIntegration");
        });

      await applicationService.finish();

      expect(publishSpy).toHaveBeenCalledWith(aggregateRoot);
      expect(publishIntegrationSpy).toHaveBeenCalledWith(aggregateRoot);
      expect(commitSpy).toHaveBeenCalled();
      // A ordem é a razão de existir desta classe: eventos de integração só
      // saem depois que o estado é durável.
      expect(order).toEqual(["publish", "commit", "publishIntegration"]);
    });
  });

  describe("fail", () => {
    it("faz rollback da unidade de trabalho", async () => {
      const rollbackSpy = vi.spyOn(uow, "rollback");
      await applicationService.fail();
      expect(rollbackSpy).toHaveBeenCalled();
    });
  });

  describe("run", () => {
    it("inicia, executa o callback, finaliza e devolve o resultado", async () => {
      const callback = vi.fn().mockResolvedValue("result");
      const spyStart = vi.spyOn(applicationService, "start");
      const spyFinish = vi.spyOn(applicationService, "finish");

      const result = await applicationService.run(callback);

      expect(spyStart).toHaveBeenCalled();
      expect(callback).toHaveBeenCalled();
      expect(spyFinish).toHaveBeenCalled();
      expect(result).toBe("result");
    });

    it("faz rollback e repropaga quando o callback lança", async () => {
      const callback = vi.fn().mockRejectedValue(new Error("test-error"));
      const spyFail = vi.spyOn(applicationService, "fail");

      await expect(applicationService.run(callback)).rejects.toThrow(
        "test-error",
      );
      expect(spyFail).toHaveBeenCalled();
    });

    it("não tenta rollback se a publicação falhar após o commit", async () => {
      uow.addAggregateRoot(new StubAggregateRoot());
      vi.spyOn(
        domainEventMediator,
        "publishIntegrationEvents",
      ).mockRejectedValue(new Error("integration failed"));
      const commit = vi.spyOn(uow, "commit");
      const rollback = vi.spyOn(uow, "rollback");

      await expect(applicationService.run(async () => "ok")).rejects.toThrow(
        "integration failed",
      );
      expect(commit).toHaveBeenCalledOnce();
      expect(rollback).not.toHaveBeenCalled();
    });

    it("tenta rollback quando o commit falha", async () => {
      const aggregateRoot = new StubAggregateRoot();
      const event = {
        aggregate_id: aggregateRoot.id,
        occurred_on: testInstant(),
        event_version: 1,
        event_name: "stub.changed",
      };
      aggregateRoot.applyEvent(event);
      uow.addAggregateRoot(aggregateRoot);
      const publish = vi.spyOn(domainEventMediator, "publish");
      vi.spyOn(uow, "commit").mockRejectedValueOnce(new Error("commit failed"));
      const rollback = vi.spyOn(uow, "rollback");
      await expect(applicationService.run(async () => "ok")).rejects.toThrow(
        "commit failed",
      );
      expect(rollback).toHaveBeenCalledOnce();
      expect(aggregateRoot.getUncommittedEvents()).toEqual([event]);

      uow.addAggregateRoot(aggregateRoot);
      await expect(applicationService.run(async () => "retried")).resolves.toBe(
        "retried",
      );
      expect(publish).toHaveBeenCalledTimes(2);
      expect(aggregateRoot.getUncommittedEvents()).toEqual([]);
    });

    it("preserva erros da operação e do rollback", async () => {
      const operationError = new Error("operation failed");
      const rollbackError = new Error("rollback failed");
      const aggregateRoot = new StubAggregateRoot();
      const event = {
        aggregate_id: aggregateRoot.id,
        occurred_on: testInstant(),
        event_version: 1,
        event_name: "stub.changed",
      };
      aggregateRoot.applyEvent(event);
      uow.addAggregateRoot(aggregateRoot);
      vi.spyOn(uow, "rollback").mockRejectedValue(rollbackError);

      const error = await applicationService
        .run(async () => {
          throw operationError;
        })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(AggregateError);
      expect((error as AggregateError).errors).toEqual([
        operationError,
        rollbackError,
      ]);
      expect(aggregateRoot.getUncommittedEvents()).toEqual([event]);
    });
  });
});
