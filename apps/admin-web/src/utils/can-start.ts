interface Person {
  roles?: readonly string[];
  scopes?: readonly string[];
  readOnlyPrincipal?: boolean;
}

/**
 * Whether to offer this person the form that starts a change. A ticked box on any role is enough;
 * Finance Controller alone is not, because it holds these functions to approve them. The server
 * checks the same thing again on every request.
 */
export function canStart(person: Person | null | undefined, functionCode: string): boolean {
  return (
    !!person &&
    person.readOnlyPrincipal !== true &&
    person.scopes?.includes(functionCode) === true &&
    person.roles?.some((role) => role !== 'FINANCE_CONTROLLER') === true
  );
}
