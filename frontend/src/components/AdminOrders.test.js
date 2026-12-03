import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AdminOrders from "./AdminOrders";
import { ToastContext } from "../context/ToastContext";
import api from "../api/axiosConfig";

jest.mock("../api/axiosConfig", () => ({ __esModule: true, default: { post: jest.fn(), get: jest.fn(), put: jest.fn() } }));

const mk = (id, status, actions, extra = {}) => ({
  _id: `000000000000000000000${id}0000`.slice(0, 24), status, paymentMethod: "cod", totalAmount: 549, createdAt: "2026-03-01T00:00:00Z",
  user: { name: "Ravi", email: "r@x.com" }, items: [{ name: "Mug", quantity: 1 }],
  shippingAddress: { street: "1 St", city: "Hyd", pincode: "500001", phone: "9876543210" },
  actions: { nextStatuses: [], ...actions }, ...extra,
});
const orders = [
  mk(1, "pending", { nextStatuses: ["shipped", "cancelled"] }),
  mk(2, "return_requested", { canResolveReturn: true, defaultReturnRefund: 500 }, { returnRequest: { status: "requested", reason: "damaged", comment: "cracked" } }),
  mk(3, "cancelled", { canRetryRefund: true }, { refund: { status: "failed", amount: 549, error: "gateway down" } }),
  mk(4, "returned", { canMarkRefundPaid: true }, { refund: { status: "manual", amount: 500 } }),
  mk(5, "delivered", {}),
];
const setup = () => {
  const reload = jest.fn();
  render(<ToastContext.Provider value={{ showToast: jest.fn() }}><AdminOrders orders={orders} reload={reload} /></ToastContext.Provider>);
  return { reload };
};
beforeEach(() => { jest.clearAllMocks(); window.confirm = jest.fn(() => true); });

test("each order shows only the buttons the server allows", () => {
  setup();
  const rows = screen.getAllByRole("row").slice(1);
  expect(within(rows[0]).getByRole("button", { name: "Mark shipped" })).toBeInTheDocument();
  expect(within(rows[0]).getByRole("button", { name: "Cancel order" })).toBeInTheDocument();
  expect(within(rows[1]).getByRole("button", { name: "Review return" })).toBeInTheDocument();
  expect(within(rows[2]).getByRole("button", { name: "Retry refund" })).toBeInTheDocument();
  expect(within(rows[2]).getByText(/gateway down/)).toBeInTheDocument();
  expect(within(rows[3]).getByRole("button", { name: "Mark refund paid" })).toBeInTheDocument();
  expect(within(rows[4]).getByText("No action needed")).toBeInTheDocument();
  expect(within(rows[4]).queryByRole("button")).toBeNull();
});

test("filter chips show counts and narrow the list", async () => {
  setup();
  expect(screen.getByRole("button", { name: /^All 5/ })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: /Cancelled 1/ }));
  expect(screen.getAllByRole("row")).toHaveLength(2);
});

test("moving an order calls the status API and reloads", async () => {
  api.put.mockResolvedValue({ data: {} });
  const { reload } = setup();
  await userEvent.click(screen.getByRole("button", { name: "Mark shipped" }));
  await waitFor(() => expect(reload).toHaveBeenCalled());
  expect(api.put).toHaveBeenCalledWith(expect.stringMatching(/\/orders\/.+\/status$/), { status: "shipped" });
});

test("rejecting a return needs a note; approving sends the refund amount", async () => {
  api.put.mockResolvedValue({ data: { refund: { status: "processed" } } });
  setup();
  await userEvent.click(screen.getByRole("button", { name: "Review return" }));
  await userEvent.click(screen.getByRole("button", { name: "Reject" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/short note/);
  expect(api.put).not.toHaveBeenCalled();
  await userEvent.clear(screen.getByLabelText(/Refund amount/));
  await userEvent.type(screen.getByLabelText(/Refund amount/), "400");
  await userEvent.click(screen.getByRole("button", { name: "Approve & refund" }));
  await waitFor(() => expect(api.put).toHaveBeenCalled());
  expect(api.put).toHaveBeenCalledWith(expect.stringMatching(/\/return$/), { action: "approve", adminNote: "", refundAmount: 400 });
});

test("a refund above the order total is blocked in the form", async () => {
  setup();
  await userEvent.click(screen.getByRole("button", { name: "Review return" }));
  await userEvent.clear(screen.getByLabelText(/Refund amount/));
  await userEvent.type(screen.getByLabelText(/Refund amount/), "9999");
  await userEvent.click(screen.getByRole("button", { name: "Approve & refund" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/between ₹1 and/);
  expect(api.put).not.toHaveBeenCalled();
});
