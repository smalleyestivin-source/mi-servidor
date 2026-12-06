'use strict';
// Única fuente de verdad: qué partes de la API de VS Code existen en el entorno aislado de CodeIDE.
// El validador la usa para decir si un plugin es compatible; el ejecutor (runner.js) las implementa.
const API_SOPORTADA = {
    window: ['showInformationMessage', 'showWarningMessage', 'showErrorMessage', 'setStatusBarMessage',
        'createStatusBarItem', 'createOutputChannel', 'activeTextEditor',
        // extras-ui.js: paneles web y diálogos (el IDE los muestra)
        'createWebviewPanel', 'showQuickPick', 'showInputBox', 'showOpenDialog', 'showSaveDialog'],
    commands: ['registerCommand', 'executeCommand', 'getCommands', 'registerTextEditorCommand'],
    languages: ['registerCompletionItemProvider', 'registerHoverProvider',
        'registerDocumentFormattingEditProvider', 'createDiagnosticCollection', 'registerDefinitionProvider',
        'registerReferenceProvider', 'registerDocumentSymbolProvider', 'registerCodeActionsProvider',
        'registerSignatureHelpProvider', 'registerDocumentRangeFormattingEditProvider',
        'getDiagnostics', 'onDidChangeDiagnostics'],
    workspace: ['getConfiguration', 'onDidChangeConfiguration', 'onDidChangeTextDocument',
        'onDidOpenTextDocument', 'onDidSaveTextDocument', 'workspaceFolders', 'textDocuments', 'applyEdit'],
    env: ['appName', 'language', 'machineId', 'sessionId', 'uriScheme', 'appRoot'],
    extensions: ['getExtension', 'all'],
    // TEMPORAL (ver extras-sesion.js): responden "sin sesión" / "sin depuración" hasta que exista el login real
    authentication: ['getSession', 'getAccounts', 'onDidChangeSessions'],
    debug: ['activeDebugSession', 'activeDebugConsole', 'breakpoints', 'onDidStartDebugSession',
        'onDidTerminateDebugSession', 'onDidChangeActiveDebugSession', 'onDidChangeBreakpoints', 'startDebugging'],
    // Sin modelos de IA por ahora: devuelve una lista vacía (luego se puede conectar al servidor de IA)
    lm: ['selectChatModels', 'onDidChangeChatModels'],
};

// Lo que NUNCA existe aquí (necesita ventanas, procesos o disco del usuario)
const API_SIN_SOPORTE_CONOCIDA = ['registerWebviewViewProvider', 'createTerminal',
    'registerDebugConfigurationProvider', 'createTreeView', 'registerTreeDataProvider',
    'registerCustomEditorProvider', 'createNotebookController'];

module.exports = { API_SOPORTADA, API_SIN_SOPORTE_CONOCIDA };
