# F0 — assessment e pendências

Este documento preserva o registro histórico da avaliação inicial e checkpoints anteriores. As afirmações nesses registros descrevem o estado observado naquele checkpoint, não o estado vigente. O estado operacional mais recente está resumido abaixo; consulte [arquitetura](architecture.md) e [operações](operations.md) para os contratos e procedimentos atuais.

## Estado observado — 2026-12-15

No revision `6f6bb09bb44c44a6609218bed017677189e575fc`, a aplicação Worker está publicada atrás de Cloudflare Access. CI pós-merge e CD manual foram aprovados para essa revisão, e os smoke checks autenticados de liveness/readiness passaram. O binding Worker, Hyperdrive, bucket R2 privado e baseline PostgreSQL foram verificados. Isso não conclui F0.

Pendências confirmadas ou não demonstradas:

- F0.A: revisar fronteiras entre runtimes, exports e dependências declaradas; os checks existentes não cobrem todos esses contratos.
- F0 operacional: reconciliar o objeto sintético R2 anterior e provar separadamente o lifecycle remoto e o adapter no Worker; a readiness não faz escrita.
- CD: a primeira falha de smoke continua sem causa-raiz porque os logs detalhados não foram recuperados.
- Access: uma segunda identidade humana ainda não foi verificada independentemente.
- Segurança operacional: revisar dependências da credencial Cloudflare administrativa temporária e revogá-la somente com autorização e plano de recuperação.
- Catálogo R2: esclarecer se o relato de Basin Catalog se refere ao catálogo Iceberg ou a outro recurso; não confundir com listagem de objetos.
- Kernel: validar o manifesto do snapshot preservado e avaliar recuperação seletiva; não aprovar primitivas sem consumidor.
- Produto: modelar domínios, bounded contexts e sequência em iniciativa separada; não iniciar implementação de produto.

A primeira falha de CD, falta de evidência ou acesso bloqueado não é por si só prova de falha atual. A aceitação final de F0 deve ser avaliada com evidência própria, sem fechamento automático.

## Registro histórico: baseline inicial

O único arquivo versionado no início era `README.md`, vazio, no commit `8b5737b`. Os 142 arquivos não rastreados em `apps/` e `packages/` constituem a entrada preexistente e não foram alterados. Não há configuração raiz de workspace nem lockfile. O remote identificado é do Home OS. A branch de trabalho é `refactor/engineering-foundation`.

## Registro histórico: achados e classificação inicial

| Componente                      | Classificação | Severidade e decisão proposta                                                                                                                                                                             |
| ------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace e manifests           | REPLACE       | Alta: packages `@br-a-vera/*`, dependências internas ausentes e falta de configuração raiz impedem build reproduzível.                                                                                    |
| Bootstrap web                   | REPLACE       | Crítica: `apps/web/src/instrumentation.ts` executa bootstrap com migrations e registra `databaseUrl`; remover esse ciclo e sanitizar diagnósticos.                                                        |
| Persistência no kernel          | REPLACE       | Alta: Drizzle está configurado para Turso e a infraestrutura libSQL está misturada ao domínio; PostgreSQL exige uma baseline e testes próprios. A existência de dados externos ainda não foi determinada. |
| CLI                             | REPLACE       | Alta: nomes e dependências pertencem ao projeto anterior; avaliar comandos administrativos mínimos.                                                                                                       |
| Primitivas de domínio e testes  | DEFER         | Avaliar individualmente e preservar apenas semântica comprovadamente relevante; não assumir que o código herdado é adequado.                                                                              |
| Artefato `tsconfig.tsbuildinfo` | REMOVE        | Baixa: artefato gerado não deve integrar a fonte; preservar a entrada até existir uma estratégia segura de rebaseline.                                                                                    |
| UI Next.js                      | REFACTOR      | Média: contém identidade herdada e pressupõe packages ausentes; decisão de stack e reaproveitamento ainda pendentes.                                                                                      |

## Registro histórico: referência Brasil à Vera — avaliação parcial somente leitura

- ADAPT: conexão direta administrativa separada da aplicação, presente em `drizzle.config.ts`; validar privilégios, segurança e lifecycle antes de implementar.
- ADAPT: PostgreSQL isolado para integração, descrito em `docker-compose.yml`; escolher versão e estratégia específicas do Home OS.
- REJECT: transportar automaticamente os workflows e configurações de deployment: contêm pressupostos e recursos do projeto original.
- DEFER: demais padrões, que ainda não foram examinados com profundidade suficiente.

Não foram lidos valores de secrets nem executados scripts no projeto de referência. A investigação foi somente leitura; não se verificou cada arquivo ou histórico.

## Registro histórico: evidência externa inicial

- [Cloudflare: PostgreSQL e Hyperdrive](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/): `pg` é recomendado e compatibilidade Node é necessária no Worker.
- [Cloudflare: Hyperdrive](https://developers.cloudflare.com/hyperdrive/get-started/): consultas elegíveis podem ser cacheadas por padrão; desabilitar cache para leituras que requerem consistência após escrita.
- [Cloudflare: OpenNext](https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/): a recomendação atual para novas aplicações Next.js é vinext; comparar maturidade e necessidade real antes da decisão web.

## Registro histórico: limitações e próximos passos

O daemon Docker está disponível. `compose.yaml` inicia PostgreSQL 17.12 local, isolado e com healthcheck; a conexão e a versão foram verificadas com `psql`. Testes de integração da aplicação e migrations ainda não foram implementados ou executados. A presença de dados SQLite reais ou ambientes remotos Home OS não foi determinada: não substituir histórico aplicado nem descartar dados sem evidência. Avaliar integralmente os arquivos herdados e seus consumidores, preservar o trabalho preexistente, estabelecer o workspace e implementar os checkpoints restantes. Não há evidência de prontidão local ou de produção.

## Registro histórico: snapshot herdado

Em 15/12/2026, foi criado um snapshot local fora do checkout em `../home-os-f0-inherited-snapshot`: 141 arquivos herdados de `apps/` e `packages/` foram copiados e comparados por SHA-256; `SHA256.json` lista os hashes. O cache gerado `apps/web/tsconfig.tsbuildinfo` foi excluído. Para recuperação, verificar os hashes do manifesto e copiar os arquivos desejados do snapshot para um diretório de revisão; não sobrescrever o checkout atual sem avaliar conflitos. Nenhum arquivo de banco ou `.env` estava presente no checkout. Essa ausência local não prova ausência de dados remotos.

O código herdado foi substituído na árvore de trabalho após essa preservação. A fundação subsequente está parcialmente implementada; consulte os documentos de arquitetura e operações para o estado atual e as lacunas, não esta avaliação inicial como descrição do sistema final.

## Registro histórico: limitações da implementação em andamento

A verificação local ainda não satisfaz G1: falta um mecanismo de detecção de drift do schema efetivo, diagnóstico administrativo completo, configuração tipada por runtime, cobertura abrangente das fronteiras e um fluxo completo de deployment. O teste manual do Worker com conexão PostgreSQL local não valida Hyperdrive remoto ou caching. O kernel ainda não possui consumidor de produção. O arquivo `.codex/config.toml` não foi criado: não foi identificada configuração compartilhada com efeito e necessidade comprovados; a descoberta da skill em uma nova sessão não foi verificada. Não existe evidência de CI remota, Cloudflare Access, backup restaurado ou recursos remotos.

## Registro histórico: F0.A — progresso parcial

Browser movido para `src/client` com typecheck próprio; composição Worker em `src/server` usa o adapter R2; builds dos testes Worker usam diretórios temporários; fixtures arquiteturais isoladas verificam kernel e browser. Kernel: DEFER, pois não tem consumidor de produção. Checks TypeScript separados para Worker e Node foram adicionados; ainda faltam uma base sem tipos ambientes e o isolamento dos testes, reforçar regras de exports e dependências não declaradas e completar a auditoria dos overrides; portanto F0.A não está concluída.

## Registro histórico: F0.I.2.2 — fechamento local de roles PostgreSQL

PostgreSQL local e CI usam major 18; o volume antigo PG17 segue preservado. A conexão direta Neon foi verificada somente para leitura em `org-cool-pine-50159705` / `dark-salad-15060996` / branch `production` / database `neondb`, PostgreSQL 18.7. Apenas `neondb_owner` existe; `public` não contém objetos de aplicação e não há schema `drizzle`. O cliente verificou o certificado TLS, mas `pg_stat_ssl` no servidor/proxy reportou `false`.

O procedimento versionado `packages/database/provisioning/roles.sql` foi aplicado repetidamente em database temporário PostgreSQL 18, incluindo migration Drizzle autenticada como migrator, verificação de ownership e testes autenticados do runtime. O runtime não acessa o histórico, não cria objetos permanentes nem administra roles; grants futuros de negócio deverão ser explícitos. Nenhuma role, grant, senha ou migration foi aplicada no Neon. A migration remota permanece bloqueada até validação de target/endpoint, histórico/checksums, compatibilidade e autorização. Ver estado e limitações em `docs/operations.md`.

## Registro histórico: F0.I.2.3 — provisioning remoto de roles

Em 15/12/2026, após autorização específica, foram provisionadas em `neondb` as roles `home_os_migrator` e `home_os_runtime`, ambas com login, sem atributos administrativos e sem membership recebida. A senha temporária aleatória foi substituída pelas credenciais geradas pelo Neon antes de habilitar login. Cada role autenticou separadamente no endpoint direto, com certificado TLS validado pelo cliente. As URLs foram gravadas apenas nos campos `HOME_OS_ADMIN_DATABASE_URL` e `HOME_OS_RUNTIME_DATABASE_URL` de `envs/.env.prod`, arquivo ignorado pelo Git e mode 0600. A reaplicação do SQL confirmou idempotência sem redefinir credenciais.

O PostgreSQL 18 concede automaticamente ao criador CREATEROLE membership ADMIN sobre as roles criadas, com `INHERIT` e `SET` desabilitados; essa membership foi inspecionada e não permite ao runtime assumir owner. O migrator possui CONNECT e CREATE no database, CREATE/USAGE em `public` e `drizzle`; runtime possui CONNECT e USAGE em `public`, sem CREATE nem acesso a `drizzle`. O schema operacional `drizzle` existe, mas nenhuma migration ou tabela de aplicação foi aplicada. Hyperdrive e produção permanecem pendentes. Ver os limites de segurança em `docs/operations.md`.

## Registro histórico: F0.I.2.4

As notas anteriores são checkpoints históricos e descrevem o estado anterior à baseline. A baseline Neon `0000_last_wonder_man` foi aplicada em `production/neondb`; o status remoto verificou uma migration com SHA-256 `eb1a72554c8c05c9f07f2014a5c98ac562785cefe617fad5ad63751f04b1f693`. Tabela, histórico, ownership, constraints e indexes correspondem aos artefatos revisados. `home_os_runtime` autenticou independentemente e possui somente SELECT em `public.application_metadata`; não acessa o histórico Drizzle nem executa escritas. Ver o estado atual do Worker, Hyperdrive, R2, Access e CD no resumo acima e em `docs/operations.md`.
