import React from "react";
import { timelineSteps } from "../utils/orders";

const OrderTimeline = ({ order }) => (
  <ol className="timeline" aria-label="Order progress">
    {timelineSteps(order).map((s) => (
      <li key={s.key} className={`${s.done ? "done" : ""} ${["cancelled", "rejected"].includes(s.key) ? "bad" : ""}`}>
        <span className="dot" />
        {s.label}
      </li>
    ))}
  </ol>
);

export default OrderTimeline;
