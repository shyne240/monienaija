import { act, renderHook } from '@testing-library/react-native';

import {
  extractVerificationCode,
  useSmsVerificationCode,
} from '../src/services/sms-verification-code';

const mockStop = jest.fn();
const mockStart = jest.fn();
jest.mock('../src/services/sms-code-listener', () => ({
  listenForSms: (listener: unknown) => {
    mockStart(listener);
    return mockStop;
  },
}));

beforeEach(() => {
  mockStart.mockReset();
  mockStop.mockReset();
});

test('finds only a standalone six-digit code', () => {
  expect(extractVerificationCode('Your MonieNaija code is 482915. It expires in 5 minutes.')).toBe(
    '482915',
  );
  expect(extractVerificationCode('482915')).toBe('482915');
  expect(extractVerificationCode('Call 08031234567 for help')).toBeNull();
  expect(extractVerificationCode(undefined)).toBeNull();
});

test('listens only while the code step is open and hands over the approved code', () => {
  const onCode = jest.fn();
  const view = renderHook(
    ({ active }: { active: boolean }) => useSmsVerificationCode(active, onCode),
    { initialProps: { active: false } },
  );
  expect(mockStart).not.toHaveBeenCalled();
  view.rerender({ active: true });
  expect(mockStart).toHaveBeenCalledTimes(1);
  act(() => mockStart.mock.calls[0][0]('Code: 482915'));
  act(() => mockStart.mock.calls[0][0]('No code here'));
  expect(onCode.mock.calls).toEqual([['482915']]);
  view.rerender({ active: false });
  expect(mockStop).toHaveBeenCalledTimes(1);
});

test('a phone that cannot detect codes still lets the customer type one', () => {
  mockStart.mockImplementation(() => {
    throw new Error('unavailable');
  });
  expect(() => renderHook(() => useSmsVerificationCode(true, jest.fn()))).not.toThrow();
});

test('the Android listener passes on the message the customer approved', () => {
  jest.isolateModules(() => {
    const stop = jest.fn();
    let emit: ((event?: { sms?: string }) => void) | undefined;
    jest.doMock('@eabdullazyanov/react-native-sms-user-consent', () => ({
      startSmsHandling: (listener: typeof emit) => {
        emit = listener;
        return stop;
      },
    }));
    const { listenForSms } = jest.requireActual<
      typeof import('../src/services/sms-code-listener.android')
    >('../src/services/sms-code-listener.android');
    const onMessage = jest.fn();
    const stopListening = listenForSms(onMessage);
    emit?.({ sms: 'Code: 482915' });
    expect(onMessage).toHaveBeenCalledWith('Code: 482915');
    stopListening();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
