# REGVIAT NAO AVR

Aplicação web de controlo de frota: quilómetros, abastecimentos, pneus, empréstimos, revisões e inspeções de cada viatura. Funciona no computador e instala-se no telemóvel.

**Versão:** 1.1.0 · **Requisitos:** Linux com systemd, Node.js 22.13 ou superior e HTTPS

## Funcionalidades

**Registos por viatura**

- Fim de serviço, com quilómetros percorridos
- Abastecimentos, com cálculo do consumo médio entre depósitos atestados
- Mudança de pneus, por posição
- Empréstimos e devoluções, com data prevista
- Revisões, com os quilómetros da próxima
- Inspeções, com resultado e data da próxima
- Custos e observações

**Controlo**

- Avisos de revisões e inspeções a aproximar-se ou ultrapassadas, e de devoluções em atraso
- Lembretes por email (opcional)
- Painel do gestor com quilómetros, consumos e custos da frota
- Exportação para CSV
- Validação dos quilómetros face aos registos anteriores e posteriores
- Histórico de entradas e alterações, visível ao gestor em **Conta**
- Cópia de segurança diária, com as últimas 30 guardadas

## Instalação numa LXC

Para uma LXC com Debian ou Ubuntu. Testado em Debian 12, Debian 13 e Ubuntu 24.04.

Execute como root **dentro da LXC**, não no servidor Proxmox. **Este comando altera o sistema:** instala o Node.js 24, o nginx, o openssl e a aplicação, e substitui o site predefinido do nginx.

```bash
apt-get update && apt-get install -y curl && curl -fsSL https://raw.githubusercontent.com/naoavr/controlo-viaturas/main/instalar-lxc.sh | bash
```

Durante a instalação aparece o utilizador `gestor` e uma palavra-passe temporária. Guarde-a: só é mostrada uma vez. No fim aparece o endereço da aplicação.

Sem opções, o certificado HTTPS é autoassinado e o browser mostra um aviso.

### Opções

Substitua o `| bash` final por `| bash -s --` seguido das opções:

| Opção | Para que serve |
|---|---|
| `--dominio frota.exemplo.pt` | Define o domínio da aplicação |
| `--email nome@exemplo.pt` | Com `--dominio`, pede um certificado Let's Encrypt e aceita os respetivos termos. A LXC tem de estar acessível da internet pela porta 80 |
| `--proxy IP` | IP do proxy à frente da LXC, para reconhecer o IP real dos visitantes. Use `127.0.0.1` se for o `cloudflared` instalado na própria LXC |

Exemplo com domínio e certificado:

```bash
curl -fsSL https://raw.githubusercontent.com/naoavr/controlo-viaturas/main/instalar-lxc.sh | bash -s -- --dominio frota.exemplo.pt --email nome@exemplo.pt
```

Se houver outro proxy com HTTPS à frente, aponte-o para a porta 80 da LXC e envie os cabeçalhos `X-Forwarded-Proto: https` e `X-Forwarded-For`. **Indique sempre `--proxy`:** sem essa opção, todos os visitantes parecem ter o mesmo IP e o limite de tentativas de entrada passa a ser partilhado.

### Instalação manual

Para instalar passo a passo, com nginx ou Apache, veja o [LEIA-ME.md](LEIA-ME.md).

## Primeira utilização

1. Abra o endereço da aplicação, entre como `gestor` e defina a sua palavra-passe.
2. Em **Conta**, crie um utilizador por pessoa e um segundo gestor.
3. Adicione as viaturas.

| | Condutor | Gestor |
|---|:---:|:---:|
| Fazer registos em qualquer viatura | Sim | Sim |
| Registar a devolução de um empréstimo | Sim | Sim |
| Ver os números dos cartões associados | Sim | Sim |
| Editar e apagar registos | Só os seus | Todos |
| Gerir viaturas e utilizadores | Não | Sim |
| Ver o painel do gestor e o histórico | Não | Sim |
| Registar mais de 20 000 km de uma só vez | Não | Sim |

Para instalar no telemóvel, use "Adicionar ao ecrã principal" no menu do Chrome (Android) ou no botão Partilhar do Safari (iPhone). É preciso internet para fazer registos.

## Configuração

A configuração está em `/etc/frota.env`. Depois de a alterar, execute `systemctl restart frota`.

| Variável | Descrição | Valor inicial |
|---|---|---|
| `PORTA` | Porta interna. Se a mudar, mude-a também no nginx ou Apache | `3000` |
| `ENDERECO` | Endereço onde a aplicação escuta | `127.0.0.1` |
| `DADOS` | Pasta da base de dados e das cópias | `/var/lib/frota` |
| `TZ` | Fuso horário | `Europe/Lisbon` |
| `ATRAS_DE_PROXY` | `1` se houver nginx, Apache ou Caddy à frente | `1` |
| `URL_APP` | Endereço público, usado nos emails | |
| `SMTP_SERVIDOR`, `SMTP_PORTA` | Servidor de email. Sem servidor, não há lembretes | porta `587` |
| `SMTP_UTILIZADOR`, `SMTP_PASSWORD` | Credenciais de email | |
| `EMAIL_DE`, `EMAIL_PARA` | Remetente e destinatários, separados por vírgula | |

## Manutenção

Execute como root ou com `sudo`.

| Tarefa | Comando | Altera algo? |
|---|---|:---:|
| Ver o estado | `systemctl status frota` | Não |
| Ver mensagens e erros | `journalctl -u frota -n 50` | Não |
| Ver entradas e tentativas falhadas | `journalctl -u frota -g acesso` | Não |
| Testar o envio de email | `frota testar-email` | Não, mas envia um email |
| Repor uma palavra-passe | `frota repor nome.utilizador` | Sim |
| Reiniciar | `systemctl restart frota` | Sim |
| Atualizar | Repetir o comando de instalação | Sim |

A atualização mantém os dados e o `/etc/frota.env`.

As cópias de segurança ficam em `/var/lib/frota/copias`, no mesmo disco. Copie essa pasta regularmente para outro local. Os passos para repor uma cópia estão no [LEIA-ME.md](LEIA-ME.md#manutenção).

## Desenvolvimento

```bash
git clone https://github.com/naoavr/controlo-viaturas.git
cd controlo-viaturas
npm ci
SEM_HTTPS=1 npm start
```

Abra `http://localhost:3000`. A palavra-passe inicial aparece no terminal. Use `SEM_HTTPS=1` só no seu computador.

Os dados ficam na pasta `dados/`. **Não a envie para o repositório.**

| Caminho | Conteúdo |
|---|---|
| `server.js` | Servidor HTTP, API, lembretes e cópias de segurança |
| `public/` | Interface web e ficheiros da aplicação instalável |
| `instalar-lxc.sh` | Instalador completo para LXC |
| `instalar.sh` | Instalador só da aplicação, para um sistema já com Node.js |
| `frota.env.exemplo` | Modelo de configuração |
| `exemplos/` | Configurações de nginx e Apache |

Feito em Node.js com SQLite (`node:sqlite`). A única dependência é o `nodemailer`.

## Dados pessoais

A aplicação guarda nomes, contactos e o histórico de alterações de cada utilizador. Informe os condutores e defina durante quanto tempo conserva os dados.

## Licenças de terceiros

O tipo de letra Overpass é distribuído com a [SIL Open Font License 1.1](public/fonts/LICENSE.txt).
