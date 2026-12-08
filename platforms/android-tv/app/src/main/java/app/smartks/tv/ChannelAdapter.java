package app.smartks.tv;

import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import androidx.annotation.NonNull;
import androidx.recyclerview.widget.RecyclerView;
import java.util.Collections;
import java.util.List;

public final class ChannelAdapter extends RecyclerView.Adapter<ChannelAdapter.Holder> {

    public interface OnChannelClick {
        void onClick(int position, Channel channel);
    }

    private List<Channel> items = Collections.emptyList();
    private int activePosition = -1;
    private final OnChannelClick listener;

    public ChannelAdapter(OnChannelClick listener) {
        this.listener = listener;
        setHasStableIds(true);
    }

    public void setItems(List<Channel> newItems, int activeIdx) {
        this.items = newItems;
        this.activePosition = activeIdx;
        notifyDataSetChanged();
    }

    public void setActivePosition(int pos) {
        int prev = activePosition;
        activePosition = pos;
        if (prev >= 0 && prev < items.size()) notifyItemChanged(prev);
        if (pos >= 0 && pos < items.size()) notifyItemChanged(pos);
    }

    @Override
    public long getItemId(int position) {
        return position;
    }

    @NonNull
    @Override
    public Holder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
        View view = LayoutInflater.from(parent.getContext())
                .inflate(R.layout.item_channel, parent, false);
        return new Holder(view);
    }

    @Override
    public void onBindViewHolder(@NonNull Holder h, int position) {
        Channel ch = items.get(position);
        h.tvIndex.setText(String.valueOf(position + 1));
        h.tvName.setText(ch.name);
        h.tvGroup.setText(ch.group);
        h.itemView.setSelected(position == activePosition);
        h.itemView.setOnClickListener(v -> {
            int pos = h.getBindingAdapterPosition();
            if (pos != RecyclerView.NO_POSITION && pos < items.size()) {
                listener.onClick(pos, items.get(pos));
            }
        });
    }

    @Override
    public int getItemCount() {
        return items.size();
    }

    static final class Holder extends RecyclerView.ViewHolder {
        final TextView tvIndex;
        final TextView tvName;
        final TextView tvGroup;

        Holder(@NonNull View itemView) {
            super(itemView);
            tvIndex = itemView.findViewById(R.id.tvIndex);
            tvName = itemView.findViewById(R.id.tvName);
            tvGroup = itemView.findViewById(R.id.tvGroup);
        }
    }
}
