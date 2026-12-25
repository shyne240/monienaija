import React, { useState } from 'react';

import type { RoleDefinitionFunctionOption } from '../services/arena4-operations-api';
import { functionWords, groupFunctions } from '../utils/function-words';
import './function-picker.css';

/** Tick boxes for what a role may do, grouped by area, with a search and "tick all" per group. */
export const FunctionPicker: React.FC<{
  functions: RoleDefinitionFunctionOption[];
  selected: string[];
  onChange: (codes: string[]) => void;
  /** Kept on this role by a safety rule; shown ticked and cannot be removed here. */
  locked?: string[];
  /** A role that can only look: anything that changes something is not offered. */
  lookOnly?: boolean;
  disabled?: boolean;
  testId: string;
}> = ({ functions, selected, onChange, locked = [], lookOnly = false, disabled, testId }) => {
  const [search, setSearch] = useState('');
  const needle = search.trim().toLowerCase();
  const offered = functions.filter((fn) => !lookOnly || fn.sensitivity === 'READ');
  const groups = groupFunctions(offered)
    .map((group) => ({
      ...group,
      shown: group.items.filter((fn) =>
        needle
          ? `${functionWords(fn.functionCode, fn.name)} ${fn.name} ${fn.functionCode} ${group.title}`
              .toLowerCase()
              .includes(needle)
          : true,
      ),
    }))
    .filter((group) => group.shown.length > 0);
  const set = (codes: string[], on: boolean) =>
    onChange(
      on ? [...new Set([...selected, ...codes])] : selected.filter((code) => !codes.includes(code)),
    );
  const count = selected.filter((code) => offered.some((fn) => fn.functionCode === code)).length;

  return (
    <div className="function-picker" data-testid={testId}>
      <div className="function-picker__top">
        <strong>What can this role do? ({count + locked.length} ticked)</strong>
        <input
          type="search"
          aria-label="Find a function"
          placeholder="Find, for example “fee” or “block”"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {groups.length === 0 ? <p>Nothing matches “{search}”.</p> : null}
      {groups.map((group) => {
        const codes = group.shown.map((fn) => fn.functionCode);
        const all = codes.every((code) => selected.includes(code));
        return (
          <fieldset key={group.title} disabled={disabled}>
            <legend>{group.title}</legend>
            <button type="button" onClick={() => set(codes, !all)}>
              {all ? 'Untick all' : 'Tick all'}
            </button>
            <div>
              {group.shown.map((fn) => (
                <label key={fn.functionCode} data-testid={`${testId}-${fn.functionCode}`}>
                  <input
                    type="checkbox"
                    checked={selected.includes(fn.functionCode)}
                    onChange={(event) => set([fn.functionCode], event.target.checked)}
                  />
                  <span>{functionWords(fn.functionCode, fn.name)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        );
      })}
      {locked.length > 0 && !needle ? (
        <fieldset disabled>
          <legend>Always kept on this role</legend>
          <div>
            {locked.map((code) => (
              <label key={code} data-testid={`${testId}-locked-${code}`}>
                <input type="checkbox" checked readOnly />
                <span>{functionWords(code)}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
    </div>
  );
};
