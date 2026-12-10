// ESLint rule (task T007, ADR-0002): outside packages/domain, money and quantities must not be
// divided (or taken modulo) directly. Division needs a rounding decision, and only the domain
// module owns rounding. Flags `/`, `%`, `/=`, `%=` when an operand is money or quantity:
//   - typed: its TypeScript type is (or is branded as) Centavos / MilliUnits (needs type info), or
//   - named: an identifier or property whose name contains "centavos" or "milli".
const NAME = /centavos|milli/i;
const TYPE = /\b(Centavos|MilliUnits)\b/;

function operandName(node) {
  if (!node) return null;
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier') {
    return node.property.name;
  }
  if (node.type === 'TSAsExpression' || node.type === 'TSNonNullExpression')
    return operandName(node.expression);
  return null;
}

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow dividing money or quantity values outside packages/domain (ADR-0002)',
    },
    schema: [],
    messages: {
      noDivision:
        "Do not use '{{op}}' on money or quantity ('{{what}}'). Call the rounding helpers in @tindahanpos/domain (ADR-0002).",
    },
  },
  create(context) {
    const services = context.sourceCode.parserServices;
    const checker = services && services.program ? services.program.getTypeChecker() : null;

    function typeText(node) {
      if (!checker || !services.esTreeNodeToTSNodeMap) return '';
      try {
        const tsNode = services.esTreeNodeToTSNodeMap.get(node);
        const type = checker.getTypeAtLocation(tsNode);
        const alias = type.aliasSymbol ? type.aliasSymbol.getName() : '';
        return `${alias} ${checker.typeToString(type)}`;
      } catch {
        return '';
      }
    }

    function moneyLike(node) {
      const name = operandName(node);
      if (name && NAME.test(name)) return name;
      const t = typeText(node);
      if (TYPE.test(t)) return t.trim();
      return null;
    }

    function check(node, op, operands) {
      for (const operand of operands) {
        const what = moneyLike(operand);
        if (what) {
          context.report({ node, messageId: 'noDivision', data: { op, what } });
          return;
        }
      }
    }

    return {
      BinaryExpression(node) {
        if (node.operator === '/' || node.operator === '%')
          check(node, node.operator, [node.left, node.right]);
      },
      AssignmentExpression(node) {
        if (node.operator === '/=' || node.operator === '%=')
          check(node, node.operator, [node.left, node.right]);
      },
    };
  },
};
