import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ReturnModal from "./ReturnModal";
import { ToastContext } from "../context/ToastContext";
import api from "../api/axiosConfig";

jest.mock("../api/axiosConfig", () => ({ __esModule: true, default: { post: jest.fn(), get: jest.fn(), put: jest.fn() } }));

const order = { _id: "507f1f77bcf86cd799439011", totalAmount: 549, actions: { defaultReturnRefund: 500, returnDeadline: "2026-03-30T00:00:00Z" } };
const setup = () => {
  const showToast = jest.fn(); const onDone = jest.fn(); const onClose = jest.fn();
  render(<ToastContext.Provider value={{ showToast }}><ReturnModal order={order} onClose={onClose} onDone={onDone} /></ToastContext.Provider>);
  return { showToast, onDone, onClose };
};
beforeEach(() => jest.clearAllMocks());

test("shows the refund amount and deadline", () => {
  setup();
  expect(screen.getByText(/₹500/)).toBeInTheDocument();
  expect(screen.getByText(/until 30 Mar 2026/)).toBeInTheDocument();
});

test("needs a reason, and a comment when the reason is Other", async () => {
  setup();
  await userEvent.click(screen.getByRole("button", { name: "Request return" }));
  expect(api.post).not.toHaveBeenCalled();
  await userEvent.selectOptions(screen.getByRole("combobox"), "other");
  await userEvent.click(screen.getByRole("button", { name: "Request return" }));
  expect(api.post).not.toHaveBeenCalled();
});

test("sends the return request and tells the page it is done", async () => {
  api.post.mockResolvedValue({ data: {} });
  const { onDone, showToast } = setup();
  await userEvent.selectOptions(screen.getByRole("combobox"), "damaged");
  await userEvent.type(screen.getByRole("textbox"), "  cracked  ");
  await userEvent.click(screen.getByRole("button", { name: "Request return" }));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(api.post).toHaveBeenCalledWith(`/orders/${order._id}/return`, { reason: "damaged", comment: "cracked" });
  expect(showToast).toHaveBeenCalled();
});

test("shows the server's message when the request is refused, and Esc closes", async () => {
  api.post.mockRejectedValue({ response: { data: { message: "The 7-day return window has ended" } } });
  const { onClose } = setup();
  await userEvent.selectOptions(screen.getByRole("combobox"), "quality");
  await userEvent.click(screen.getByRole("button", { name: "Request return" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("return window has ended");
  await userEvent.keyboard("{Escape}");
  expect(onClose).toHaveBeenCalled();
});
