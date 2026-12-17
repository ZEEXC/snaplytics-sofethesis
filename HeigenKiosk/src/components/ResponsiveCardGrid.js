import React, { useState } from "react";
import { View } from "react-native";

const TWO_COLUMN_MIN_WIDTH = 680;

export default function ResponsiveCardGrid({
    items,
    availableWidth,
    gap,
    renderItem,
}) {
    const [measuredWidth, setMeasuredWidth] = useState(0);
    const gridWidth = measuredWidth || availableWidth;
    const columns = gridWidth >= TWO_COLUMN_MIN_WIDTH ? 2 : 1;
    const itemWidth =
        columns === 2 ? Math.floor((gridWidth - gap) / 2) : undefined;
    const rows = [];

    for (let i = 0; i < items.length; i += columns) {
        rows.push(items.slice(i, i + columns));
    }

    return (
        <View
            style={{ gap }}
            onLayout={(event) => setMeasuredWidth(event.nativeEvent.layout.width)}
        >
            {rows.map((row, rowIndex) => (
                <View
                    key={`card-row-${rowIndex}`}
                    style={{
                        flexDirection: columns === 2 ? "row" : "column",
                        gap,
                    }}
                >
                    {row.map((item, index) =>
                        renderItem(item, itemWidth, index),
                    )}
                </View>
            ))}
        </View>
    );
}
