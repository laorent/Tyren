import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const chatInterfacePath = path.join(repoRoot, 'components', 'ChatInterface.tsx');
const inputAreaPath = path.join(repoRoot, 'components', 'InputArea.tsx');

function parseTsx(filePath) {
    return ts.createSourceFile(
        filePath,
        fs.readFileSync(filePath, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
    );
}

function unwrapExpression(node) {
    while (
        ts.isParenthesizedExpression(node)
        || ts.isAsExpression(node)
        || ts.isTypeAssertionExpression(node)
        || ts.isNonNullExpression(node)
        || ts.isSatisfiesExpression(node)
    ) {
        node = node.expression;
    }
    return node;
}

function visitNodes(root, predicate) {
    const matches = [];

    function visit(node) {
        if (predicate(node)) matches.push(node);
        ts.forEachChild(node, visit);
    }

    visit(root);
    return matches;
}

function findChatInterface(sourceFile) {
    return sourceFile.statements.find((statement) =>
        ts.isFunctionDeclaration(statement)
        && statement.name?.text === 'ChatInterface'
    );
}

function hasHistoryLoadedFromHook(component) {
    return visitNodes(component, (node) =>
        ts.isVariableDeclaration(node)
        && ts.isObjectBindingPattern(node.name)
        && node.initializer
        && ts.isCallExpression(node.initializer)
        && ts.isIdentifier(node.initializer.expression)
        && node.initializer.expression.text === 'useChatHistory'
    ).some((declaration) => declaration.name.elements.some((element) =>
        ts.isIdentifier(element.name)
        && element.name.text === 'isHistoryLoaded'
        && (!element.propertyName
            || (ts.isIdentifier(element.propertyName)
                && element.propertyName.text === 'isHistoryLoaded'))
    ));
}

function getJsxAttributeExpression(element, attributeName) {
    const attribute = element.attributes.properties.find((property) =>
        ts.isJsxAttribute(property)
        && ts.isIdentifier(property.name)
        && property.name.text === attributeName
    );

    if (!attribute?.initializer || !ts.isJsxExpression(attribute.initializer)) return undefined;
    return attribute.initializer.expression;
}

function findInputArea(sourceFile) {
    return visitNodes(sourceFile, (node) =>
        (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))
        && ts.isIdentifier(node.tagName)
        && node.tagName.text === 'InputArea'
    )[0];
}

function isNotIdentifier(node, identifierName) {
    node = unwrapExpression(node);
    return ts.isPrefixUnaryExpression(node)
        && node.operator === ts.SyntaxKind.ExclamationToken
        && ts.isIdentifier(unwrapExpression(node.operand))
        && unwrapExpression(node.operand).text === identifierName;
}

function hasTopLevelNotCanSendDisjunct(expression) {
    if (!expression) return false;
    expression = unwrapExpression(expression);

    if (ts.isBinaryExpression(expression)
        && expression.operatorToken.kind === ts.SyntaxKind.BarBarToken
    ) {
        return hasTopLevelNotCanSendDisjunct(expression.left)
            || hasTopLevelNotCanSendDisjunct(expression.right);
    }

    return isNotIdentifier(expression, 'canSend');
}

function isDirectReturn(statement) {
    if (ts.isReturnStatement(statement)) return true;
    return ts.isBlock(statement)
        && statement.statements.some((child) => ts.isReturnStatement(child));
}

function statementContainsOnSendCall(statement) {
    return visitNodes(statement, (node) =>
        ts.isCallExpression(node)
        && ts.isIdentifier(node.expression)
        && node.expression.text === 'onSend'
    ).length > 0;
}

function hasEarlyCanSendGuard(inputAreaSource) {
    const handler = visitNodes(inputAreaSource, (node) =>
        ts.isVariableDeclaration(node)
        && ts.isIdentifier(node.name)
        && node.name.text === 'handleSend'
        && node.initializer
        && ts.isArrowFunction(node.initializer)
        && node.initializer.body
        && ts.isBlock(node.initializer.body)
    )[0];

    if (!handler) return false;
    const statements = handler.initializer.body.statements;
    const sendIndex = statements.findIndex(statementContainsOnSendCall);
    if (sendIndex < 0) return false;

    return statements.slice(0, sendIndex).some((statement) =>
        ts.isIfStatement(statement)
        && !statement.elseStatement
        && hasTopLevelNotCanSendDisjunct(statement.expression)
        && isDirectReturn(statement.thenStatement)
    );
}

function findSendButton(sourceFile) {
    return visitNodes(sourceFile, (node) => {
        if (!(ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))) return false;
        if (!ts.isIdentifier(node.tagName) || node.tagName.text !== 'button') return false;

        const onClick = getJsxAttributeExpression(node, 'onClick');
        return Boolean(onClick
            && ts.isIdentifier(unwrapExpression(onClick))
            && unwrapExpression(onClick).text === 'handleSend');
    })[0];
}

test('ChatInterface passes history readiness to InputArea as canSend', () => {
    const component = findChatInterface(parseTsx(chatInterfacePath));
    assert.ok(component, 'ChatInterface component should exist');
    assert.ok(
        hasHistoryLoadedFromHook(component),
        'ChatInterface should consume isHistoryLoaded from useChatHistory()',
    );

    const inputArea = findInputArea(component);
    assert.ok(inputArea, 'ChatInterface should render InputArea');
    const canSend = getJsxAttributeExpression(inputArea, 'canSend');
    assert.ok(canSend, 'InputArea should receive a canSend prop');
    assert.ok(
        ts.isIdentifier(unwrapExpression(canSend))
            && unwrapExpression(canSend).text === 'isHistoryLoaded',
        'InputArea canSend should be wired directly to isHistoryLoaded',
    );
});

test('InputArea handleSend returns before sending when canSend is false', () => {
    assert.ok(
        hasEarlyCanSendGuard(parseTsx(inputAreaPath)),
        'handleSend should early-return on !canSend before calling onSend',
    );
});

test('InputArea send button is disabled when canSend is false', () => {
    const sendButton = findSendButton(parseTsx(inputAreaPath));
    assert.ok(sendButton, 'InputArea send button should call handleSend');

    const disabled = getJsxAttributeExpression(sendButton, 'disabled');
    assert.ok(disabled, 'InputArea send button should have a disabled condition');
    assert.ok(
        hasTopLevelNotCanSendDisjunct(disabled),
        'send button disabled condition should include !canSend as a disjunct',
    );
});
