# Sistema Integrado de Gestão de Supermercado

Base funcional de ERP + PDV para execução local em Windows e publicação do código no GitHub.

## Tecnologia
- Node.js 20+
- Express (API)
- SQLite (banco persistente local)
- HTML/CSS/JavaScript (interface sem etapa de compilação)
- JWT e bcryptjs (sessões e hash de senhas)
- PDFKit (relatórios/comprovantes PDF)

## Executar no Windows
1. Instale o Node.js LTS (20 ou superior).
2. Extraia o projeto.
3. Abra o PowerShell nesta pasta.
4. Execute:
   ```powershell
   Copy-Item .env.example .env
   npm install
   npm start
   ```
5. Abra `http://localhost:3000`.

Na primeira abertura, crie a conta principal do fiscal no assistente inicial.

## Publicar no GitHub
1. Crie um repositório vazio no GitHub.
2. Extraia esta pasta.
3. Abra o terminal dentro dela e execute:
   ```bash
   git init
   git add .
   git commit -m "Primeira versão do ERP de supermercado"
   git branch -M main
   git remote add origin https://github.com/SEU-USUARIO/SEU-REPOSITORIO.git
   git push -u origin main
   ```
Não envie `.env`, banco de dados real, certificados digitais, senhas ou dados de clientes ao GitHub.

## O que já funciona nesta versão
- Assistente de criação do primeiro fiscal.
- Login, logout, sessão JWT e senha armazenada com hash.
- Perfis Fiscal e Funcionário.
- Cadastro, edição e desativação de funcionários pelo fiscal.
- Cadastro e consulta de produtos.
- PDV com busca por código/nome, quantidade e pagamento misto.
- Registro de vendas e baixa automática do estoque em transação.
- Histórico de vendas e geração de comprovante PDF.
- Abertura/fechamento de caixa, sangria e suprimento.
- Autorização individual do fiscal para operações restritas.
- Registro de auditoria para ações críticas.
- Backup manual do banco pelo painel fiscal.

## Limites importantes
Este repositório é uma primeira versão funcional e extensível, não uma solução fiscal homologada nem pronta para operar legalmente um supermercado sem implantação profissional. A emissão de NFC-e/NF-e, assinatura com certificado, comunicação SEFAZ, SAT/MFE quando aplicável, TEF, PIX integrado, balanças, impressoras fiscais e acionamento físico de gaveta dependem de provedores, credenciais, ambiente estadual, homologação e equipamentos específicos. Não são simulados neste projeto.

Antes de uso comercial:
- Faça revisão de segurança e testes de carga/recuperação.
- Configure HTTPS, gestão segura de segredos e backups externos.
- Integre um provedor fiscal autorizado e valide as regras tributárias com contador.
- Valide impressora, gaveta, leitor e TEF no equipamento real.
- Implemente controle de acesso físico e política de retenção/LGPD.
- Faça conciliação financeira e testes de fechamento.

## Estrutura
```
src/
  db.js          banco e tabelas
  server.js      API, autenticação e regras de negócio
public/
  index.html     interface
  app.js         comportamento da interface
  styles.css     visual
data/            banco local criado automaticamente
```
