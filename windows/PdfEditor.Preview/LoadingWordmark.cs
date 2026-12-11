using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace PdfEditor.Preview;

public sealed class LoadingWordmark : Control
{
    private const double ViewWidth = 92, ViewHeight = 25, Baseline = 18.5;

    protected override void OnRender(DrawingContext context)
    {
        double scale = ActualWidth / ViewWidth;
        var text = new FormattedText(MainWindow.ProductName, CultureInfo.InvariantCulture, FlowDirection.LeftToRight,
            new Typeface(FontFamily, FontStyle, FontWeight, FontStretch), 24 * scale, Foreground,
            VisualTreeHelper.GetDpi(this).PixelsPerDip);
        double baseline = ActualHeight / 2 + (Baseline - ViewHeight / 2) * scale;
        context.DrawText(text, new Point((ActualWidth - text.Width) / 2, baseline - text.Baseline));
    }
}
