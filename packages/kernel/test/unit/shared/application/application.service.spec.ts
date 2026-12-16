import EventEmitter2 from "eventemitter2";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AggregateRoot } from "../../../../src/shared/domain/aggregate-root";
import { DomainEventMediator } from "../../../../src/shared/domain/events/domain-event-mediator";
import type { IUnitOfWork } from "../../../../src/shared/domain/repository/unit-of-work.interface";
import type { ValueObject } from "../../../../src/shared/domain/value-object";
import { UnitOfWorkFakeInMemory } from "../../../adapters/in-memory/fake-unit-of-work-in-memory";
import { ApplicationService } from "../../../../src/shared/application/application.service";

class StubAggregateRoot extends AggregateRoot {
  get entity_id(): ValueObject {
    throw new Error("Method not implemented.");
  }
  toJSON(): unknown {
    throw new Error("Method not implemented.");
  }
}

describe("ApplicationService", () => {
  let uow: IUnitOfWork;
  let domainEventMediator: DomainEventMediator;
  let applicationService: ApplicationService;

  beforeEach(() => {
    uow = new UnitOfWorkFakeInMemory();
    domainEventMediator = new DomainEventMediator(new EventEmitter2());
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
  });
});
