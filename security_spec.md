# Especificação de Segurança — Controle de Fila COOTRAMO

## 1. Invariantes de Dados
1. **Isolamento de PINs (`/unitSecrets` e `/pinChallenges`)**: Nenhum motorista comum pode listar ou ler PINs de outras unidades. Somente administradores leem `/unitSecrets`, e `/pinChallenges` nunca permite `list`.
2. **Vínculo estrito de sessão do motorista (`/driverSessions/{uid}`)**: Um usuário só pode criar/atualizar seu próprio `driverSessions/{uid}` se fornecer um `pinHash` que exista em `/pinChallenges` e pertença ao `unitId` informado.
3. **Ação na fila restrita à própria unidade (`/queueEntries/{entryId}`)**: Motoristas só podem criar, atualizar ou remover entradas da fila cuja `unitId` corresponda à `unitId` vinculada ao seu `/driverSessions/{uid}` (exceto renumeração de posições realizada atomicamente em transações quando outro motorista entra/sai — ou via regra de transição válida).
4. **Acesso administrativo multi-sessão (`/admins/{uid}`)**: Somente o e-mail administrador inicial (`tavares345@gmail.com`) ou usuários que comprovarem o hash da senha vigente em `/adminPasscodes/{passcodeHash}` podem registrar-se em `/admins/{uid}`.
5. **Integridade de esquema e tipos**: Todas as gravações passam por validadores `isValid*()` com verificação estrita de chaves (`hasAll`/`hasOnly`), tipos, limites de tamanho e `request.time`.

## 2. Payloads Adversariais ("Dirty Dozen")
1. **Leitura de PINs por motorista**: `list` ou `get` em `/unitSecrets` sem ser admin -> `PERMISSION_DENIED`.
2. **Enumeração de hashes de PIN**: `list` em `/pinChallenges` -> `PERMISSION_DENIED`.
3. **Forjar sessão para outra unidade**: `setDoc(/driverSessions/uid, { unitId: "2", pinHash: "<hash_invalido>" })` -> `PERMISSION_DENIED`.
4. **Motorista tentar marcar disponibilidade para outra unidade**: `create` em `/queueEntries` com `unitId: "2"` estando autenticado na unidade `"1"` -> `PERMISSION_DENIED`.
5. **Sobrescrever unidade existente no cadastro**: `create` em `/units/1` por não-admin -> `PERMISSION_DENIED`.
6. **Escalação de privilégio em `/admins/{uid}` com senha errada**: `create` com `passcodeHash` inexistente -> `PERMISSION_DENIED`.
7. **Shadow Update (campo extra não permitido)**: `update` em `/units/1` enviando campo fantasma `{ isAdmin: true }` -> `PERMISSION_DENIED`.
8. **Payload gigante (Denial of Wallet)**: `create` em `/units/99` com `name` de 5000 caracteres -> `PERMISSION_DENIED`.
9. **ID envenenado**: `create` em `/units/invalid_long_id_with_slashes` -> `PERMISSION_DENIED`.
10. **Leitura de `/adminPasscodes`**: `get` ou `list` em `/adminPasscodes` -> `PERMISSION_DENIED`.
11. **Edição ou exclusão de histórico ou estatísticas**: `update` ou `delete` em `/historyLogs/{id}` ou `/tripLogs/{id}` -> `PERMISSION_DENIED`.
12. **Usuário não verificado / deslogado**: qualquer escrita em `/queueEntries` ou `/tripLogs` sem `email_verified == true` -> `PERMISSION_DENIED`.
13. **Leitura de estatísticas por motorista**: `list` ou `get` em `/tripLogs` sem ser admin -> `PERMISSION_DENIED`.
