# REGVIAT NAO AVR: instalação em Linux com Node.js

## Antes de começar

- Linux com systemd e acesso `sudo` (os exemplos usam Debian ou Ubuntu).
- Node.js 22.13 ou superior, instalado para todo o sistema: `node -v`
- Um subdomínio, por exemplo `frota.suaempresa.pt`, a apontar para o servidor.
- Portas 80 e 443 abertas. A porta 3000 não deve ficar aberta ao exterior.

## 1. Instalar

```
unzip frota-servidor.zip
cd frota-servidor
sudo bash instalar.sh
```

No fim aparece o utilizador `gestor` e uma palavra-passe temporária. Guarde-a.

## 2. Configurar

```
sudo nano /etc/frota.env
sudo systemctl restart frota
```

Preencha `URL_APP`. Para receber lembretes por email, preencha também os campos `SMTP_` e `EMAIL_` e teste:

```
sudo frota testar-email
```

## 3. Ativar o HTTPS

O HTTPS é obrigatório: sem ele não é possível entrar nem instalar no telemóvel.

**Com nginx**

```
sudo apt install nginx certbot python3-certbot-nginx
sudo cp exemplos/nginx.conf /etc/nginx/sites-available/frota
sudo nano /etc/nginx/sites-available/frota
sudo ln -s /etc/nginx/sites-available/frota /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d frota.suaempresa.pt
```

**Com Apache**

```
sudo apt install certbot python3-certbot-apache
sudo a2enmod proxy proxy_http
sudo cp exemplos/apache.conf /etc/apache2/sites-available/frota.conf
sudo nano /etc/apache2/sites-available/frota.conf
sudo a2ensite frota && sudo systemctl reload apache2
sudo certbot --apache -d frota.suaempresa.pt
```

## 4. Primeira utilização

1. Abra `https://frota.suaempresa.pt`, entre como `gestor` e defina a sua palavra-passe.
2. Em **Conta**, crie um utilizador por pessoa. Cada um recebe uma palavra-passe temporária, que muda ao entrar.
3. Crie um segundo gestor, para não depender de uma só pessoa.
4. Adicione as viaturas.

| | Condutor | Gestor |
|---|---|---|
| Fazer registos em qualquer viatura | Sim | Sim |
| Registar a devolução de um empréstimo | Sim | Sim |
| Editar e apagar registos | Só os seus | Todos |
| Ver os números dos cartões | Sim | Sim |
| Adicionar, editar e eliminar viaturas | Não | Sim |
| Ver o painel do gestor | Não | Sim |
| Gerir utilizadores | Não | Sim |

## 5. Instalar no telemóvel

- **Android (Chrome):** menu ⋮ e "Adicionar ao ecrã principal" ou "Instalar aplicação".
- **iPhone (Safari):** botão Partilhar e "Adicionar ao ecrã principal".

É preciso internet para fazer registos.

## Manutenção

| Tarefa | Comando |
|---|---|
| Ver o estado | `systemctl status frota` |
| Ver mensagens e erros | `sudo journalctl -u frota -n 50` |
| Repor uma palavra-passe | `sudo frota repor ana.silva` |
| Atualizar a aplicação | extrair a nova versão e repetir `sudo bash instalar.sh` |

**Lembretes por email.** Cada alerta é enviado uma vez quando surge e outra se o limite for ultrapassado. Os empréstimos em atraso são avisados uma vez.

**Cópias de segurança.** É feita uma por dia em `/var/lib/frota/copias`, com as últimas 30 guardadas. Ficam no mesmo disco: copie essa pasta regularmente para outro local.

**Repor uma cópia** (substitui os dados atuais):

```
sudo systemctl stop frota
sudo mv /var/lib/frota/frota.db /var/lib/frota/frota-antiga.db
sudo rm -f /var/lib/frota/frota.db-wal /var/lib/frota/frota.db-shm
sudo install -o frota -g frota -m 600 /var/lib/frota/copias/frota-AAAA-MM-DD.db /var/lib/frota/frota.db
sudo systemctl start frota
```

**Dados pessoais.** A aplicação guarda nomes, contactos e o histórico de alterações de cada utilizador. Informe os condutores e defina durante quanto tempo conserva os dados.
