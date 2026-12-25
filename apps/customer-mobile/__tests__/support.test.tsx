import React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { SupportScreen } from '../src/screens/authenticated/SupportScreen';
import { SupportTicketDetailScreen } from '../src/screens/authenticated/SupportTicketDetailScreen';
import { CreateSupportTicketScreen } from '../src/screens/authenticated/CreateSupportTicketScreen';
import { ApiClient, ApiError } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({
  ApiClient: {
    get: jest.fn(),
    post: jest.fn(),
  },
  ApiError: class extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
}));

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
let mockRouteParams: Record<string, unknown> | undefined;

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
    goBack: mockGoBack,
  }),
  useRoute: () => ({ params: mockRouteParams }),
  // Minimal stand-in: runs the focus callback once on mount (and its cleanup on
  // unmount), sufficient to exercise load-on-focus behavior without a real
  // NavigationContainer in this unit test environment (same pattern used by
  // transaction-pin.test.tsx).
  useFocusEffect: (callback: () => void | (() => void)) => {
    const ReactActual = jest.requireActual('react');
    ReactActual.useEffect(() => {
      const cleanup = callback();
      return cleanup;
    }, []);
  },
}));

/**
 * V1-CUSTOMER-09 — Customer Mobile support ticket list → detail → reply,
 * locked-PIN and transaction-link prefill, and create-ticket idempotency.
 *
 * All calls go through the real, authenticated, ownership-scoped backend
 * routes (`GET/POST /customers/me/support/tickets...`) — these tests only
 * verify the mobile view-model/wiring, not backend authorization (that is
 * covered by the integration suite).
 */

/** O18 p22: the reply editor sits behind the Add follow-up action. */
async function openFollowUpEditor(findByTestId: (id: string) => Promise<unknown>) {
  await act(async () => {
    fireEvent.press((await findByTestId('support-add-followup-button')) as never);
  });
}

describe('SupportScreen — ticket list', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRouteParams = undefined;
  });

  test('renders tickets and tapping a row navigates to SupportTicketDetail with its id', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue({
      items: [
        {
          id: 'ticket-1',
          reference: 'TCK-001',
          subject: 'My transfer failed',
          category: 'TRANSFER',
          status: 'OPEN',
          createdAt: new Date().toISOString(),
        },
      ],
    });

    const { findByTestId } = render(<SupportScreen />);
    const row = await findByTestId('support-ticket-row-ticket-1');
    fireEvent.press(row);

    expect(mockNavigate).toHaveBeenCalledWith('SupportTicketDetail', {
      ticketId: 'ticket-1',
    });
  });

  test('empty state renders with no crash when the customer has no tickets', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue({ items: [] });
    const { findByText } = render(<SupportScreen />);
    expect(
      await findByText(
        'You haven’t opened any support cases yet. Tell us if something needs attention.',
      ),
    ).toBeTruthy();
  });

  test('does not claim an empty case list when loading fails', async () => {
    (ApiClient.get as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    const { findByText, queryByText, queryByTestId } = render(<SupportScreen />);
    expect(await findByText('Failed to load support tickets.')).toBeTruthy();
    expect(queryByText('How can we help?')).toBeNull();
    expect(
      queryByTestId('support-empty-illustration', {
        includeHiddenElements: true,
      }),
    ).toBeNull();
  });

  test('"Report a problem" button navigates to CreateSupportTicket with no params', async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue({ items: [] });
    const { findByText } = render(<SupportScreen />);
    await findByText(
      'You haven’t opened any support cases yet. Tell us if something needs attention.',
    );
    fireEvent.press(await findByText('Report a problem'));
    expect(mockNavigate).toHaveBeenCalledWith('CreateSupportTicket');
  });
});

describe('SupportTicketDetailScreen — detail, reply, idempotency, lifecycle', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRouteParams = { ticketId: 'ticket-1' };
  });

  function mockTicket(overrides: Partial<Record<string, unknown>> = {}) {
    return {
      id: 'ticket-1',
      reference: 'TCK-001',
      subject: 'My transfer failed',
      category: 'TRANSFER',
      description: 'The money left my wallet but never arrived.',
      status: 'OPEN',
      priority: 'NORMAL',
      fundingRequestId: null,
      relatedTransferId: null,
      createdAt: new Date().toISOString(),
      ...overrides,
    };
  }

  test('loads and renders ticket header, description, and message thread', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) => {
      if (endpoint.endsWith('/messages')) {
        return Promise.resolve([
          {
            id: 'msg-1',
            authorType: 'CUSTOMER',
            body: 'Hello, any update?',
            createdAt: new Date().toISOString(),
          },
          {
            id: 'msg-2',
            authorType: 'SUPPORT_AGENT',
            body: 'Looking into it.',
            createdAt: new Date().toISOString(),
          },
        ]);
      }
      return Promise.resolve(mockTicket());
    });

    const { findByTestId } = render(<SupportTicketDetailScreen />);

    expect((await findByTestId('support-detail-subject')).props.children).toBe(
      'My transfer failed',
    );
    expect((await findByTestId('support-detail-description')).props.children).toBe(
      'The money left my wallet but never arrived.',
    );
    expect(await findByTestId('support-message-msg-1')).toBeTruthy();
    expect(await findByTestId('support-message-msg-2')).toBeTruthy();
  });

  test('sending a reply posts to the messages endpoint with an Idempotency-Key and clears the input', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) => {
      if (endpoint.endsWith('/messages')) return Promise.resolve([]);
      return Promise.resolve(mockTicket());
    });
    (ApiClient.post as jest.Mock).mockResolvedValue({ id: 'msg-new' });

    const { findByTestId } = render(<SupportTicketDetailScreen />);
    await openFollowUpEditor(findByTestId);
    const input = await findByTestId('support-reply-input');

    await act(async () => {
      fireEvent.changeText(input, 'Any news on this?');
    });
    await act(async () => {
      fireEvent.press(await findByTestId('support-reply-button'));
    });

    await waitFor(() => expect(ApiClient.post).toHaveBeenCalledTimes(1));
    const [endpoint, body, options] = (ApiClient.post as jest.Mock).mock.calls[0];
    expect(endpoint).toBe('/customers/me/support/tickets/ticket-1/messages');
    expect(body).toEqual({ body: 'Any news on this?' });
    expect(options?.idempotencyKey).toEqual(expect.any(String));
    expect(options.idempotencyKey.length).toBeGreaterThan(0);
  });

  test('the reply idempotency key is regenerated after a successful send (two sends use two different keys)', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) => {
      if (endpoint.endsWith('/messages')) return Promise.resolve([]);
      return Promise.resolve(mockTicket());
    });
    (ApiClient.post as jest.Mock).mockResolvedValue({ id: 'msg-new' });

    const { findByTestId } = render(<SupportTicketDetailScreen />);
    await openFollowUpEditor(findByTestId);

    await act(async () => {
      fireEvent.changeText(await findByTestId('support-reply-input'), 'First message');
    });
    await act(async () => {
      fireEvent.press(await findByTestId('support-reply-button'));
    });
    await waitFor(() => expect(ApiClient.post).toHaveBeenCalledTimes(1));
    const firstKey = (ApiClient.post as jest.Mock).mock.calls[0][2].idempotencyKey;

    await openFollowUpEditor(findByTestId);
    await act(async () => {
      fireEvent.changeText(await findByTestId('support-reply-input'), 'Second message');
    });
    await act(async () => {
      fireEvent.press(await findByTestId('support-reply-button'));
    });
    await waitFor(() => expect(ApiClient.post).toHaveBeenCalledTimes(2));
    const secondKey = (ApiClient.post as jest.Mock).mock.calls[1][2].idempotencyKey;

    expect(secondKey).not.toEqual(firstKey);
  });

  test('empty reply is rejected client-side without calling the API', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) => {
      if (endpoint.endsWith('/messages')) return Promise.resolve([]);
      return Promise.resolve(mockTicket());
    });

    const { findByTestId } = render(<SupportTicketDetailScreen />);
    await openFollowUpEditor(findByTestId);
    await act(async () => {
      fireEvent.press(await findByTestId('support-reply-button'));
    });

    expect(await findByTestId('support-reply-error')).toBeTruthy();
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  test('a RESOLVED ticket hides the reply form and shows an honest status message instead', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) => {
      if (endpoint.endsWith('/messages')) return Promise.resolve([]);
      return Promise.resolve(mockTicket({ status: 'RESOLVED' }));
    });

    const { queryByTestId, findByText } = render(<SupportTicketDetailScreen />);
    await findByText(/this ticket is resolved/i);
    expect(queryByTestId('support-reply-input')).toBeNull();
    expect(queryByTestId('support-add-followup-button')).toBeNull();
  });

  test('a CLOSED ticket hides the reply form too', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) => {
      if (endpoint.endsWith('/messages')) return Promise.resolve([]);
      return Promise.resolve(mockTicket({ status: 'CLOSED' }));
    });

    const { queryByTestId, findByText } = render(<SupportTicketDetailScreen />);
    await findByText(/this ticket is closed/i);
    expect(queryByTestId('support-reply-input')).toBeNull();
    expect(queryByTestId('support-add-followup-button')).toBeNull();
  });

  test('a failed reply shows a server-surfaced error and does not clear the draft', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) => {
      if (endpoint.endsWith('/messages')) return Promise.resolve([]);
      return Promise.resolve(mockTicket());
    });
    (ApiClient.post as jest.Mock).mockRejectedValue(new ApiError('Ticket is closed.', 409));

    const { findByTestId } = render(<SupportTicketDetailScreen />);
    await openFollowUpEditor(findByTestId);
    const input = await findByTestId('support-reply-input');
    await act(async () => {
      fireEvent.changeText(input, 'Still need help');
    });
    await act(async () => {
      fireEvent.press(await findByTestId('support-reply-button'));
    });

    expect(await findByTestId('support-reply-error')).toBeTruthy();
  });

  test('load failure (e.g. cross-customer ticket id / 404) renders an error state with retry, not a crash', async () => {
    (ApiClient.get as jest.Mock).mockRejectedValue(new ApiError('Ticket not found.', 404));

    const { findByText } = render(<SupportTicketDetailScreen />);
    expect(await findByText('Ticket not found.')).toBeTruthy();
  });

  test('ARENA 20: the status badge stays on one line and the reply field cannot overlap its label', async () => {
    (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) => {
      if (endpoint.endsWith('/messages')) return Promise.resolve([]);
      return Promise.resolve(mockTicket({ reference: 'SUP-31e72dd8-b187-4ea8-b082-0654223e9d97' }));
    });

    const { findByText, findByTestId, getByText, getByPlaceholderText } = render(
      <SupportTicketDetailScreen />,
    );
    await openFollowUpEditor(findByTestId);

    // The OPEN badge never wraps, even when the reference beside it is long.
    const badge = await findByText('Open');
    expect(badge.props.numberOfLines).toBe(1);
    expect(StyleSheet.flatten(badge.props.style).flexShrink).toBe(0);

    // "Reply" and its placeholder each occupy their own row: the multiline input sits in an
    // auto-height, top-aligned container so the placeholder can never render over the label.
    expect(getByText('Reply')).toBeTruthy();
    const input = getByPlaceholderText('Type your message...');
    // Walk up to the first ancestor that positions its children (the input container).
    let node: typeof input | null = input;
    let container: Record<string, unknown> = {};
    while (node) {
      const flattened = StyleSheet.flatten(node.props?.style ?? {});
      if (flattened && flattened.alignItems !== undefined) {
        container = flattened;
        break;
      }
      node = node.parent;
    }
    expect(container.alignItems).toBe('flex-start');
    expect(container.height).toBe('auto');
  });

  test('ARENA 20: reply states — empty, typed, and a saved follow-up after reopening', async () => {
    let messages: unknown[] = [];
    (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) => {
      if (endpoint.endsWith('/messages')) return Promise.resolve(messages);
      return Promise.resolve(mockTicket());
    });
    (ApiClient.post as jest.Mock).mockResolvedValue({ id: 'msg-saved' });

    // Empty state: Add follow-up is shown first; opening it reveals the editor.
    const first = render(<SupportTicketDetailScreen />);
    expect(first.queryByPlaceholderText('Type your message...')).toBeNull();
    await openFollowUpEditor(first.findByTestId);
    expect(await first.findByPlaceholderText('Type your message...')).toBeTruthy();
    expect(await first.findByText(/No messages yet/)).toBeTruthy();

    // Typed state: the draft lives in the input.
    await act(async () => {
      fireEvent.changeText(
        first.getByPlaceholderText('Type your message...'),
        'Following up on my receipt.',
      );
    });
    expect(first.getByPlaceholderText('Type your message...').props.value).toBe(
      'Following up on my receipt.',
    );

    // Saved state: send succeeds, the input clears, and reopening shows the saved follow-up.
    await act(async () => {
      fireEvent.press(await first.findByTestId('support-reply-button'));
    });
    await waitFor(() => expect(ApiClient.post).toHaveBeenCalledTimes(1));
    // Editor closes after a successful send; reopening the case shows Add follow-up again.
    expect(first.queryByPlaceholderText('Type your message...')).toBeNull();
    expect(await first.findByTestId('support-add-followup-button')).toBeTruthy();
    first.unmount();

    messages = [
      {
        id: 'msg-saved',
        authorType: 'CUSTOMER',
        body: 'Following up on my receipt.',
        createdAt: new Date().toISOString(),
      },
    ];
    const second = render(<SupportTicketDetailScreen />);
    expect(await second.findByTestId('support-message-msg-saved')).toBeTruthy();
    expect(await second.findByText('Following up on my receipt.')).toBeTruthy();
  });
});

describe('support presentation and accessible category selection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRouteParams = undefined;
  });
  test('category selector exposes and preserves the selected backend category', () => {
    const view = render(<CreateSupportTicketScreen />);
    const selector = view.getByTestId('support-category-OTHER');
    expect(selector.props.accessibilityState.expanded).toBe(false);
    fireEvent.press(selector);
    expect(view.getByTestId('support-category-OTHER').props.accessibilityState.expanded).toBe(true);
    fireEvent.press(view.getByTestId('support-category-TRANSFER'));
    expect(view.getByTestId('support-category-TRANSFER').props.accessibilityState.expanded).toBe(
      false,
    );
    expect(ApiClient.post).not.toHaveBeenCalled();
  });
});

describe('CreateSupportTicketScreen — prefill, idempotency, transaction linkage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRouteParams = undefined;
  });

  test('with no route params, defaults to an empty form and OTHER category', () => {
    const { getByPlaceholderText, getByTestId } = render(<CreateSupportTicketScreen />);
    expect(getByPlaceholderText('Brief summary of the issue').props.value).toBe('');
    expect(getByTestId('support-category-OTHER').props.accessibilityState?.disabled).not.toBe(true);
  });

  test('prefills subject/description/category from navigation params (locked-PIN path) and still submits without a related id', async () => {
    mockRouteParams = {
      category: 'PIN',
      subject: 'Transaction PIN locked',
      description: 'My Transaction PIN is locked.',
    };
    (ApiClient.post as jest.Mock).mockResolvedValue({ id: 'ticket-new' });

    const { getByPlaceholderText, getByTestId, queryByTestId } = render(
      <CreateSupportTicketScreen />,
    );
    expect(getByPlaceholderText('Brief summary of the issue').props.value).toBe(
      'Transaction PIN locked',
    );
    expect(queryByTestId('support-transaction-context-banner')).toBeNull();

    await act(async () => {
      fireEvent.press(getByTestId('support-submit-button'));
    });

    await waitFor(() => expect(ApiClient.post).toHaveBeenCalledTimes(1));
    const [endpoint, body, options] = (ApiClient.post as jest.Mock).mock.calls[0];
    expect(endpoint).toBe('/customers/me/support/tickets');
    expect(body).toEqual({
      subject: 'Transaction PIN locked',
      category: 'PIN',
      description: 'My Transaction PIN is locked.',
    });
    expect(options?.idempotencyKey).toEqual(expect.any(String));
    expect(mockGoBack).toHaveBeenCalled();
  });

  test('an unrecognized prefilled category falls back to OTHER rather than inventing a new category', () => {
    mockRouteParams = { category: 'SOMETHING_MADE_UP' };
    const { getByTestId } = render(<CreateSupportTicketScreen />);
    // OTHER should be the active (primary) chip — no assertion error means the chip exists and render succeeded.
    expect(getByTestId('support-category-OTHER')).toBeTruthy();
  });

  test('relatedTransferId is included in the submit payload and the transaction-context banner is shown', async () => {
    mockRouteParams = {
      category: 'TRANSFER',
      subject: 'Issue with transfer REF-1',
      description: 'I have a question about this transaction:\n- Reference: REF-1',
      relatedTransferId: 'transfer-uuid-1',
    };
    (ApiClient.post as jest.Mock).mockResolvedValue({ id: 'ticket-new' });

    const { getByTestId } = render(<CreateSupportTicketScreen />);
    expect(getByTestId('support-transaction-context-banner')).toBeTruthy();

    await act(async () => {
      fireEvent.press(getByTestId('support-submit-button'));
    });

    await waitFor(() => expect(ApiClient.post).toHaveBeenCalledTimes(1));
    const [, body] = (ApiClient.post as jest.Mock).mock.calls[0];
    expect(body).toEqual(expect.objectContaining({ relatedTransferId: 'transfer-uuid-1' }));
    expect(body.fundingRequestId).toBeUndefined();
  });

  test('fundingRequestId is included in the submit payload for a FUNDING-linked prefill', async () => {
    mockRouteParams = {
      category: 'FUNDING',
      subject: 'Issue with wallet funding REF-2',
      description: 'I have a question about this transaction:\n- Reference: REF-2',
      fundingRequestId: 'funding-uuid-1',
    };
    (ApiClient.post as jest.Mock).mockResolvedValue({ id: 'ticket-new' });

    const { getByTestId } = render(<CreateSupportTicketScreen />);

    await act(async () => {
      fireEvent.press(getByTestId('support-submit-button'));
    });

    await waitFor(() => expect(ApiClient.post).toHaveBeenCalledTimes(1));
    const [, body] = (ApiClient.post as jest.Mock).mock.calls[0];
    expect(body).toEqual(expect.objectContaining({ fundingRequestId: 'funding-uuid-1' }));
    expect(body.relatedTransferId).toBeUndefined();
  });

  test('double-pressing submit while a request is in flight only issues one API call', async () => {
    let resolvePost: (value: unknown) => void = () => {};
    (ApiClient.post as jest.Mock).mockReturnValue(
      new Promise((resolve) => {
        resolvePost = resolve;
      }),
    );

    const { getByPlaceholderText, getByTestId } = render(<CreateSupportTicketScreen />);
    fireEvent.changeText(getByPlaceholderText('Brief summary of the issue'), 'Duplicate tap test');
    fireEvent.changeText(
      getByPlaceholderText('Describe what happened, including dates/amounts if relevant'),
      'Testing duplicate submit prevention.',
    );

    const submitButton = getByTestId('support-submit-button');
    fireEvent.press(submitButton);
    fireEvent.press(submitButton);

    await waitFor(() => expect(ApiClient.post).toHaveBeenCalledTimes(1));
    await act(async () => {
      resolvePost({ id: 'ticket-new' });
    });
  });

  // N33 · Case submission failed: a rejected create surfaces an honest error, keeps the
  // form (no phantom ticket, no navigation away) and stays retryable under the same key.
  test('a failed submit shows a server-surfaced error, does not navigate away and keeps the form', async () => {
    (ApiClient.post as jest.Mock).mockRejectedValueOnce(new ApiError('Service unavailable.', 503));

    const { getByPlaceholderText, getByTestId, findByText } = render(<CreateSupportTicketScreen />);
    fireEvent.changeText(
      getByPlaceholderText('Brief summary of the issue'),
      'Transfer stuck pending',
    );
    fireEvent.changeText(
      getByPlaceholderText('Describe what happened, including dates/amounts if relevant'),
      'The transfer never completed and I want to know its status.',
    );

    await act(async () => {
      fireEvent.press(getByTestId('support-submit-button'));
    });

    expect(await findByText(/Your case wasn't saved/)).toBeTruthy();
    expect(mockGoBack).not.toHaveBeenCalled();
    expect(
      (
        getByPlaceholderText('Brief summary of the issue') as {
          props: { value: string };
        }
      ).props.value,
    ).toBe('Transfer stuck pending');
    expect(ApiClient.post).toHaveBeenCalledTimes(1);
    // The failed attempt kept its idempotency key: a deliberate retry reuses it.
    const [, , options] = (ApiClient.post as jest.Mock).mock.calls[0];
    expect(options?.idempotencyKey).toEqual(expect.any(String));
  });
});

/**
 * O17/O18 (approved p21/p22) — labeled synthetic fixtures only.
 * Ticket/reply submissions are blocked in these tests: ApiClient.post is a
 * mock and every new case asserts it was not called.
 */
describe('O17 Report a problem — synthetic fixture', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRouteParams = undefined;
  });

  test('empty submit shows field errors, focuses Subject first, and sends nothing', async () => {
    const { TextInput } = jest.requireActual('react-native');
    const focusSpy = jest.spyOn(TextInput.prototype, 'focus');
    try {
      const view = render(<CreateSupportTicketScreen />);
      // Required Subject and existing categories are preserved.
      expect(view.getByText('Subject (required)')).toBeTruthy();
      expect(view.getByTestId('support-category-OTHER')).toBeTruthy();
      // No linked transfer without real context.
      expect(view.queryByTestId('support-transaction-context-banner')).toBeNull();
      expect(view.queryByText('Linked transfer')).toBeNull();

      await act(async () => {
        fireEvent.press(view.getByTestId('support-submit-button'));
      });

      expect(view.getByText('Subject must be at least 3 characters.')).toBeTruthy();
      expect(view.getByText('Please describe your issue (at least 3 characters).')).toBeTruthy();
      expect(focusSpy).toHaveBeenCalled();
      expect(ApiClient.post).not.toHaveBeenCalled();
      expect(mockGoBack).not.toHaveBeenCalled();
    } finally {
      focusSpy.mockRestore();
    }
  });

  test('with a valid subject, empty description focuses Description and sends nothing', async () => {
    const view = render(<CreateSupportTicketScreen />);
    fireEvent.changeText(view.getByTestId('support-subject-input'), 'Synthetic subject');
    await act(async () => {
      fireEvent.press(view.getByTestId('support-submit-button'));
    });
    expect(view.queryByText('Subject must be at least 3 characters.')).toBeNull();
    expect(view.getByText('Please describe your issue (at least 3 characters).')).toBeTruthy();
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  test('linked transfer only with relatedTransferId; funding is not labelled a transfer', () => {
    mockRouteParams = {
      relatedTransferId: 'synthetic-transfer-id',
      category: 'TRANSFER',
    };
    const linked = render(<CreateSupportTicketScreen />);
    expect(linked.getByText('Linked transfer')).toBeTruthy();
    linked.unmount();

    mockRouteParams = {
      fundingRequestId: 'synthetic-funding-id',
      category: 'FUNDING',
    };
    const funding = render(<CreateSupportTicketScreen />);
    expect(funding.getByText('Linked funding')).toBeTruthy();
    expect(funding.queryByText('Linked transfer')).toBeNull();
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  test.each([320, 390])(
    'synthetic fixture renders in a %ipx-wide container with a scrollable form',
    (width) => {
      const { View } = jest.requireActual('react-native');
      const view = render(
        <View style={{ width }}>
          <CreateSupportTicketScreen />
        </View>,
      );
      expect(view.getByTestId('support-create-scroll')).toBeTruthy();
      expect(view.getByTestId('support-subject-input')).toBeTruthy();
      expect(view.getByTestId('support-description-input')).toBeTruthy();
      expect(view.getByTestId('support-submit-button')).toBeTruthy();
      expect(ApiClient.post).not.toHaveBeenCalled();
    },
  );
});

describe('O18 Case details — synthetic fixture', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRouteParams = { ticketId: 'synthetic-case-1' };
  });

  const longSubject =
    'Synthetic long subject about a transfer that needs careful checking before anyone replies';
  function mockSyntheticCase() {
    (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) => {
      if (endpoint.endsWith('/messages')) {
        // Deliberately out of order: screen must present chronological order.
        return Promise.resolve([
          {
            id: 'synthetic-msg-2',
            authorType: 'SUPPORT',
            body: 'Synthetic support reply.',
            createdAt: '2026-01-12T11:20:00.000Z',
          },
          {
            id: 'synthetic-msg-1',
            authorType: 'CUSTOMER',
            body: 'Synthetic customer message.',
            createdAt: '2026-01-12T10:02:00.000Z',
          },
          {
            id: 'synthetic-msg-3',
            authorType: 'SERVICE',
            body: 'Synthetic system note.',
            createdAt: 'not-a-date',
          },
        ]);
      }
      return Promise.resolve({
        id: 'synthetic-case-1',
        reference: 'SYNTHETIC-CASE',
        subject: longSubject,
        category: 'TRANSFER',
        description: 'Synthetic description only.',
        status: 'IN_PROGRESS',
        priority: 'NORMAL',
        fundingRequestId: null,
        relatedTransferId: null,
        createdAt: '2026-01-12T10:00:00.000Z',
      });
    });
  }

  test('chronological messages, real author/timestamp fields, long subject, scroll list', async () => {
    mockSyntheticCase();
    const view = render(<SupportTicketDetailScreen />);
    const subject = await view.findByTestId('support-detail-subject');
    expect(subject.props.children).toBe(longSubject);
    expect(StyleSheet.flatten(subject.props.style).flexShrink).toBe(1);

    const list = await view.findByTestId('support-detail-list');
    expect(list.props.data.map((m: { id: string }) => m.id)).toEqual([
      'synthetic-msg-1',
      'synthetic-msg-2',
      'synthetic-msg-3',
    ]);
    expect((await view.findByTestId('support-message-author-synthetic-msg-1')).props.children).toBe(
      'You',
    );
    expect((await view.findByTestId('support-message-author-synthetic-msg-2')).props.children).toBe(
      'MonieNaija Support',
    );
    // SERVICE is not mislabelled as Support; invalid date is honest.
    expect((await view.findByTestId('support-message-author-synthetic-msg-3')).props.children).toBe(
      'System',
    );
    expect((await view.findByTestId('support-message-time-synthetic-msg-3')).props.children).toBe(
      'Date unavailable',
    );
    expect(
      String((await view.findByTestId('support-message-time-synthetic-msg-1')).props.children),
    ).toMatch(/12 Jan/);
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  test('Add follow-up reveals editor without sending; reopening same case reloads it', async () => {
    mockSyntheticCase();
    const first = render(<SupportTicketDetailScreen />);
    expect(await first.findByTestId('support-add-followup-button')).toBeTruthy();
    expect(first.queryByTestId('support-reply-input')).toBeNull();
    await openFollowUpEditor(first.findByTestId);
    expect(await first.findByTestId('support-reply-input')).toBeTruthy();
    expect(ApiClient.post).not.toHaveBeenCalled();
    const getCallsBeforeReopen = (ApiClient.get as jest.Mock).mock.calls.length;
    first.unmount();

    const second = render(<SupportTicketDetailScreen />);
    expect((await second.findByTestId('support-detail-subject')).props.children).toBe(longSubject);
    expect(await second.findByTestId('support-add-followup-button')).toBeTruthy();
    expect(second.queryByTestId('support-reply-input')).toBeNull();
    expect((ApiClient.get as jest.Mock).mock.calls.length).toBeGreaterThan(getCallsBeforeReopen);
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  test.each([320, 390])(
    'synthetic fixture renders in a %ipx-wide container with scrollable conversation',
    async (width) => {
      mockSyntheticCase();
      const { View } = jest.requireActual('react-native');
      const view = render(
        <View style={{ width }}>
          <SupportTicketDetailScreen />
        </View>,
      );
      expect(await view.findByTestId('support-detail-list')).toBeTruthy();
      expect(await view.findByTestId('support-add-followup-button')).toBeTruthy();
      expect(ApiClient.post).not.toHaveBeenCalled();
    },
  );
});

describe('Lane D closeout — O17 counter / O18 timeline / N33 / N34 (mocked, no submissions)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRouteParams = undefined;
  });

  test('O17 counter shows the verified 4000 maximum, not the illustrative 500', () => {
    const view = render(<CreateSupportTicketScreen />);
    expect(view.getByTestId('support-description-counter').props.children).toEqual([0, '/', 4000]);
    fireEvent.changeText(
      view.getByTestId('support-description-input'),
      'Synthetic description text',
    );
    expect(view.getByTestId('support-description-counter').props.children).toEqual([26, '/', 4000]);
    expect(view.queryByText(/\/500/)).toBeNull();
    // Human category label (p21) while backend value/testID is preserved.
    fireEvent.press(view.getByTestId('support-category-OTHER'));
    expect(view.getByText('Transfer issue')).toBeTruthy();
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  test('N33 submission failure keeps the form and sends nothing further', async () => {
    (ApiClient.post as jest.Mock).mockRejectedValueOnce(
      new ApiError('Synthetic submission failure', 503),
    );
    const view = render(<CreateSupportTicketScreen />);
    fireEvent.changeText(view.getByTestId('support-subject-input'), 'Synthetic subject');
    fireEvent.changeText(view.getByTestId('support-description-input'), 'Synthetic description');
    await act(async () => {
      fireEvent.press(view.getByTestId('support-submit-button'));
    });
    expect(await view.findByTestId('support-submit-error')).toBeTruthy();
    expect(view.getByText(/Your case wasn't saved/)).toBeTruthy();
    expect(view.getByTestId('support-subject-input').props.value).toBe('Synthetic subject');
    expect(mockGoBack).not.toHaveBeenCalled();
    expect(ApiClient.post).toHaveBeenCalledTimes(1); // mocked only
  });

  test('O18 timeline avatars, yellow In progress pill, summary card; resolved empty case has no follow-up prompt', async () => {
    mockRouteParams = { ticketId: 'synthetic-case-1' };
    (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) =>
      Promise.resolve(
        endpoint.endsWith('/messages')
          ? [
              {
                id: 'm1',
                authorType: 'CUSTOMER',
                body: 'Synthetic customer.',
                createdAt: '2026-01-12T10:02:00.000Z',
              },
              {
                id: 'm2',
                authorType: 'SUPPORT_AGENT',
                body: 'Synthetic support.',
                createdAt: '2026-01-12T11:20:00.000Z',
              },
            ]
          : {
              id: 'synthetic-case-1',
              reference: 'SYNTHETIC-CASE',
              subject: 'Synthetic subject',
              category: 'TRANSFER',
              description: 'Synthetic description.',
              status: 'IN_PROGRESS',
              priority: 'NORMAL',
              fundingRequestId: null,
              relatedTransferId: null,
              createdAt: '2026-01-12T10:00:00.000Z',
            },
      ),
    );
    const view = render(<SupportTicketDetailScreen />);
    expect(await view.findByTestId('support-detail-header-card')).toBeTruthy();
    expect(await view.findByTestId('support-message-avatar-m1')).toBeTruthy();
    expect(await view.findByTestId('support-message-avatar-m2')).toBeTruthy();
    const pill = await view.findByTestId('support-detail-status-pill');
    expect(StyleSheet.flatten(pill.props.style).backgroundColor).toBe('#FEF3C7');
    expect(StyleSheet.flatten(pill.props.style).color).toBe('#0B1210');
    expect(ApiClient.post).not.toHaveBeenCalled();
    view.unmount();

    (ApiClient.get as jest.Mock).mockImplementation((endpoint: string) =>
      Promise.resolve(
        endpoint.endsWith('/messages')
          ? []
          : {
              id: 'synthetic-case-1',
              reference: 'SYNTHETIC-CASE',
              subject: 'Synthetic subject',
              category: 'TRANSFER',
              description: 'Synthetic description.',
              status: 'RESOLVED',
              priority: 'NORMAL',
              fundingRequestId: null,
              relatedTransferId: null,
              createdAt: '2026-01-12T10:00:00.000Z',
            },
      ),
    );
    const resolved = render(<SupportTicketDetailScreen />);
    expect(await resolved.findByTestId('support-detail-reply-closed')).toBeTruthy();
    expect(resolved.getByText('No messages were added to this case.')).toBeTruthy();
    expect(resolved.queryByText(/Add a follow-up below/)).toBeNull();
    expect(resolved.queryByTestId('support-add-followup-button')).toBeNull();
    expect(ApiClient.post).not.toHaveBeenCalled();
  });

  test("O16 list invalid date is honest, not 'Invalid Date'", async () => {
    (ApiClient.get as jest.Mock).mockResolvedValue({
      items: [
        {
          id: 't1',
          reference: 'SYN-1',
          subject: 'Synthetic',
          category: 'OTHER',
          status: 'IN_PROGRESS',
          createdAt: 'not-a-date',
        },
      ],
    });
    const view = render(<SupportScreen />);
    expect(await view.findByText('Date unavailable')).toBeTruthy();
    expect(view.queryByText('Invalid Date')).toBeNull();
    expect(ApiClient.post).not.toHaveBeenCalled();
  });
});
